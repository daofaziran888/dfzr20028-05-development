import { notify } from "../client.js";
import {
  ACTION_TARGET,
  reassignmentCandidates,
  sameDayRinseMaintain,
  shiftQueue,
  claimForIsolation,
  suspendOrder,
  haltAfterSprayed,
} from "./engine.js";

const STORAGE_KEY = "ancient-tree-patrol:entries";
const $ = (id) => document.getElementById(id);

function today() {
  return new Date().toISOString().slice(0, 10);
}

function readDB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeDB(db) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

function rows(db, key) {
  return db[key] ?? (db[key] = []);
}

function setStatus(row, status, abnormal = row.abnormal) {
  row.status = status;
  row.pending = status === "待确认";
  row.abnormal = abnormal;
}

const now = today();
$("today").textContent = now;

function dispatch(rowId, action, db) {
  const controls = rows(db, "control");
  const row = controls.find((r) => Number(r.id) === rowId);
  if (!row) throw new Error(`没有找到编号为 ${rowId} 的防治记录`);
  const target = ACTION_TARGET[action];
  const status = String(row.status);

  if (action === "领单改隔离观察") {
    if (status !== "待确认") throw new Error("仅待确认药单可领单");
    Object.assign(row, claimForIsolation(row, now, "现场领班"));
    setStatus(row, target);
  } else if (action === "挂起原单") {
    if (status !== "待确认") throw new Error("仅待确认药单可挂起");
    Object.assign(row, suspendOrder(row, "安全间隔未到，转人手处理其他虫害树"));
    setStatus(row, target);
  } else if (action === "恢复挂起") {
    if (status !== "已挂起") throw new Error("仅已挂起药单可恢复");
    setStatus(row, target);
  } else if (action === "登记实际施药") {
    if (status === "已确认" || status === "已停喷") throw new Error("该防治单已完成施药");
    if (status === "已挂起") throw new Error("药单已挂起，请先恢复挂起再登记施药");
    setStatus(row, target);
    const rinse = sameDayRinseMaintain(row, rows(db, "maintain"), now, "现场领班");
    if (rinse) rows(db, "maintain").push(rinse);
  } else if (action === "停喷通知") {
    if (status === "已撤回" || status === "已停喷") throw new Error("该防治单无需再停喷");
    if (status === "已确认") {
      // 通知迟到：树确实已喷，实际用量必须保住
      Object.assign(row, haltAfterSprayed(row, now));
      setStatus(row, target, true);
    } else {
      setStatus(row, target);
    }
  } else {
    throw new Error(`未登记的动作：${action}`);
  }
  writeDB(db);
  return controls;
}

function button(label, action, row, db, rerender) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "secondary";
  btn.textContent = label;
  btn.addEventListener("click", () => {
    try {
      dispatch(Number(row.id), action, db);
      notify(`已${label}（防治单 #${row.id}）`);
      rerender();
    } catch (err) {
      notify(err.message, true);
    }
  });
  return btn;
}

function kv(k, v) {
  const wrap = document.createElement("div");
  wrap.className = "kv";
  const key = document.createElement("span");
  key.textContent = k;
  const val = document.createElement("strong");
  val.textContent = v;
  wrap.append(key, val);
  return wrap;
}

function renderQueue(db) {
  const shift = $("shift").value;
  const queue = shiftQueue(rows(db, "control"), shift);
  const host = $("queue");
  host.replaceChildren();

  const stats = $("stats");
  stats.replaceChildren(
    statCell("工序总数", queue.length),
    statCell("今晚可领", queue.filter((q) => q.claimable).length),
    statCell("间隔拦截", queue.filter((q) => q.blocked).length),
  );

  if (!queue.length) {
    host.append(empty("本班次暂无待处置药单。"));
    return;
  }
  for (const item of queue) {
    const row = rows(db, "control").find((r) => Number(r.id) === item.controlId);
    const card = document.createElement("article");
    card.className = `card ${item.blocked ? "blocked" : "ok"}`;

    const head = document.createElement("h3");
    head.textContent = `${item.treeCode} · ${item.drugName}（${item.dose || "用量未填"}）`;
    const badge = document.createElement("span");
    badge.className = `badge ${item.claimable ? "allow" : item.blocked ? "deny" : "muted"}`;
    badge.textContent = item.status === "已挂起"
      ? "已挂起"
      : item.claimable ? "可领取" : "间隔未到";
    head.append(badge);
    card.append(head);

    card.append(
      kv("病虫害", item.pestCode || "—"),
      kv("计划施药", `${item.sprayDate} · ${item.shift}班`),
      kv("施药人", item.operator || "—"),
    );

    if (item.blocked) {
      const next = item.interval.nextEligibleDate;
      card.append(kv("下次可喷日期", next));
      for (const b of item.interval.blockers) {
        const line = document.createElement("div");
        line.className = "blocker";
        line.textContent = `${b.drugName}：${b.sprayDate} 已施药，间隔标准 ${b.intervalDays} 天，${b.eligibleDate} 解禁（还差 ${b.daysRemaining} 天）`;
        card.append(line);
      }
      const actions = document.createElement("div");
      actions.className = "card-actions";
      actions.append(
        button("领单改隔离观察", "领单改隔离观察", row, db, renderAll),
        button("挂起原单转人手", "挂起原单", row, db, renderAll),
      );
      card.append(actions);
    } else if (item.status === "已挂起") {
      const actions = document.createElement("div");
      actions.className = "card-actions";
      actions.append(button("恢复挂起", "恢复挂起", row, db, renderAll));
      card.append(actions);
    } else {
      const tip = document.createElement("p");
      tip.className = "meta-line";
      tip.textContent = "安全间隔已满足，可按计划喷洒，施药确认后自动办理当日冲洗。";
      const actions = document.createElement("div");
      actions.className = "card-actions";
      actions.append(
        button("登记实际施药", "登记实际施药", row, db, renderAll),
        button("停喷通知", "停喷通知", row, db, renderAll),
      );
      card.append(tip, actions);
    }
    host.append(card);
  }
}

function renderReassign(db) {
  const shift = $("shift").value;
  const blockedTrees = new Set(
    shiftQueue(rows(db, "control"), shift).filter((q) => q.blocked).map((q) => q.treeCode),
  );
  const candidates = reassignmentCandidates(rows(db, "control"), "", shift).filter(
    (c) => !blockedTrees.has(c.treeCode) || c.claimable,
  );
  const host = $("reassign");
  host.replaceChildren();

  if (!candidates.length) {
    host.append(empty("没有可立即喷药的替代树，领班无需再派人，按隔离观察或挂起处理即可。"));
    return;
  }
  const head = document.createElement("p");
  head.innerHTML = `本班次另有 <strong>${candidates.length}</strong> 株间隔合格的虫害树，<strong class="dose-kept">领班需要再派人</strong>转场：`;
  host.append(head);
  for (const c of candidates) {
    const line = document.createElement("div");
    line.className = "card ok";
    line.append(
      kv("树木编号", c.treeCode),
      kv("可用药单", `#${c.controlId} · ${c.drugName}（${c.dose}）`),
      kv("计划日期", c.sprayDate),
    );
    host.append(line);
  }
}

function renderHalted(db) {
  const host = $("halted");
  host.replaceChildren();
  // 已喷药（含迟到停喷）的药单：按药单自身状态与喷药要素过滤。
  const sprayed = rows(db, "control")
    .filter((r) => ["已确认", "已停喷"].includes(String(r.status)))
    .filter((r) => String(r["用药名称"] ?? "").trim() !== "")
    .filter((r) => String(r["施药日期"] ?? "").trim() !== "")
    .filter((r) => String(r["用药量"] ?? "").trim() !== "")
    .filter((r) => !String(r["防治方法"] ?? "").includes("隔离"));

  if (!sprayed.length) {
    host.append(empty("暂无已喷药树木的停喷记录。"));
    return;
  }
  for (const row of sprayed) {
    const card = document.createElement("article");
    card.className = "card";
    const head = document.createElement("h3");
    head.textContent = `${row["树木编号"]} · ${row["用药名称"]}`;
    const badge = document.createElement("span");
    badge.className = `badge ${row.status === "已停喷" ? "deny" : "allow"}`;
    badge.textContent = row.status === "已停喷" ? "已停喷·用量保留" : "已喷药";
    head.append(badge);
    card.append(head);
    card.append(
      kv("实际施药日", String(row["施药日期"])),
      kv("实际用量", String(row["用药量"] || "—")),
    );
    const dose = document.createElement("p");
    dose.className = "meta-line";
    dose.innerHTML = `迟到停喷不清除实际用量：<span class="dose-kept">${row["用药量"] || "—"}</span> 据实保留在药单中。`;
    card.append(dose);
    if (row.status === "已确认") {
      const actions = document.createElement("div");
      actions.className = "card-actions";
      actions.append(button("送达停喷通知（迟到）", "停喷通知", row, db, renderAll));
      card.append(actions);
    }
    host.append(card);
  }
}

function statCell(label, value) {
  const cell = document.createElement("div");
  cell.className = "cell";
  const strong = document.createElement("strong");
  strong.textContent = String(value);
  const small = document.createElement("small");
  small.textContent = label;
  cell.append(strong, small);
  return cell;
}

function empty(text) {
  const p = document.createElement("p");
  p.className = "meta-line";
  p.textContent = text;
  return p;
}

function renderAll() {
  const db = readDB();
  if (!db || !Array.isArray(db.control)) {
    notify("本机还没有工作台数据，请先在线打开一次工作台完成初始化", true);
    return;
  }
  renderQueue(db);
  renderReassign(db);
  renderHalted(db);
}

$("shift").addEventListener("change", renderAll);
$("refresh").addEventListener("click", () => {
  renderAll();
  notify("已按本机最新药单重新核验");
});
renderAll();
