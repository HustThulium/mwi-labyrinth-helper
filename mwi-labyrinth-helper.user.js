// ==UserScript==
// @name         银河奶牛放置-迷宫路线和分享
// @namespace    Thulium/mwi-labyrinth-helper
// @author       Thulium
// @version      1.0.1
// @license      MIT
// @icon         data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2216%22%20fill%3D%22%23424d8e%22%2F%3E%3Cg%20fill%3D%22none%22%20stroke%3D%22white%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Ccircle%20cx%3D%2215%22%20cy%3D%2216%22%20r%3D%224%22%2F%3E%3Cpath%20d%3D%22M19%2016h12v16H15v16h29V14l10%205-10%205%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E
// @description  根据迷宫自动化设置标出最省斗篷的出口路线，支持查看并列路线，一键将本层进度、剩余道具和本次用时填入聊天框。
// @homepageURL  https://github.com/HustThulium/mwi-labyrinth-helper
// @supportURL   https://github.com/HustThulium/mwi-labyrinth-helper/issues
// @updateURL    https://github.com/HustThulium/mwi-labyrinth-helper/releases/latest/download/mwi-labyrinth-helper.user.js
// @downloadURL  https://github.com/HustThulium/mwi-labyrinth-helper/releases/latest/download/mwi-labyrinth-helper.user.js
// @match        https://www.milkywayidle.com/*
// @match        https://milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://milkywayidlecn.com/*
// @match        https://test.milkywayidlecn.com/*
// @grant        unsafeWindow
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const supplies = [['torch', '火把'], ['shroud', '斗篷'], ['beacon', '探照灯']];
  const quality = { basic: '基础', advanced: '进阶', expert: '专家' };
  const tier = id => id?.split('/').pop().split('_')[0];
  const count = n => Number.isInteger(n) && n >= 0 ? n : '?';

  function describeSupply(run, [key, label]) {
    const id = run[key + 'ItemHrid'];
    const n = run[key + 'Count'];
    if (!id && !n) return label + '×0（未带）';
    return (quality[tier(id)] ?? '未知品质') + label + '×' + count(n);
  }

  function successPercent(id, level) {
    const cap = { basic: 50, advanced: 100, expert: 999 }[tier(id)];
    if (!cap || !level) return null;
    return Math.max(0, Math.min(100, 100 - 2 * (level - cap)));
  }

  function snapshot(run, size, wouldSkip) {
    if (!run?.roomData || run.isActive === false || !Number.isInteger(run.currentFloor)
      || run.currentFloor < 1 || size !== Math.min(8, run.currentFloor + 3)) return null;
    const cells = Array.from({ length: size * size }, (_, i) => {
      const room = run.roomData[Math.floor(i / size)]?.[i % size];
      const type = room?.roomType?.split('/').pop();
      const cleared = i === 0 || room?.isCleared === true;
      const exit = i === size * size - 1;
      const visible = cleared || !!room && Object.keys(room).length > 0;
      const treasure = type === 'treasure';
      const challenge = type === 'combat' || type === 'skilling';
      const unknown = !cleared && !exit && !treasure && !challenge;
      const skip = challenge && !cleared && !exit ? wouldSkip(room, i) : false;
      const rate = skip ? successPercent(run.shroudItemHrid, room.recommendedLevel) : null;
      return { cleared, exit, visible, unknown, skip, rate };
    });
    if (!cells.slice(1).some(c => c.visible)) return null;
    return {
      size, cells, floor: run.currentFloor, open: cells.at(-1).cleared,
      chests: count(run.remainingTreasureRooms ?? (run.totalTreasureRooms === 0 ? 0 : null)),
      supplies: supplies.map(item => describeSupply(run, item)),
      stock: run.shroudCount ?? 0, unclassified: cells.some(c => typeof c.skip !== 'boolean'),
    };
  }

  function runStart(run) {
    const start = run?.startedAt ?? run?.startTime;
    const ms = typeof start === 'number' ? start : Date.parse(start);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }

  // Match the game's loot panel. A run can have separate exploration
  // records if another action was started between floors.
  function runDuration(start, logs) {
    if (!start || !Array.isArray(logs)) return null;
    const segments = new Map();
    for (const log of logs) {
      if (log?.actionHrid !== '/actions/labyrinth/explore') continue;
      const from = Date.parse(log.startTime);
      if (!Number.isFinite(from) || from < start) continue;
      const active = Number(log.totalActiveMillis);
      const ms = active > 0 ? active : Date.parse(log.endTime) - from;
      if (!Number.isFinite(ms) || ms < 0) continue;
      // Local loot-history extensions may retain several snapshots of one row.
      segments.set(from, Math.max(ms, segments.get(from) ?? 0));
    }
    if (!segments.size) return null;
    return [...segments.values()].reduce((sum, ms) => sum + ms, 0);
  }

  function formatDuration(ms) {
    let seconds = Math.floor(ms / 1000);
    const parts = [];
    for (const [unit, length] of [['y',31536000], ['d',86400], ['h',3600], ['m',60], ['s',1]]) {
      if (seconds >= length) parts.push(Math.floor(seconds / length) + unit);
      seconds %= length;
    }
    return parts.join(' ') || '0s';
  }

  function shareText(board, duration = null) {
    const explored = board.cells.filter(c => c.cleared).length;
    return [
      `【迷宫】第${board.floor}层`, `剩余宝箱${board.chests}个`,
      `已探索${explored}/${board.cells.length}格`, board.open ? '出口已开' : '出口未开',
      ...board.supplies,
      ...(duration == null ? [] : ['本次用时 ' + formatDuration(duration)]),
    ].join('，');
  }

  function neighbors(i, size) {
    const result = [];
    if (i % size < size - 1) result.push(i + 1);
    if (i + size < size * size) result.push(i + size);
    if (i % size) result.push(i - 1);
    if (i >= size) result.push(i - size);
    return result;
  }

  // A cleared component can be crossed for free. Keep just one edge to
  // each next actionable room, regardless of how many cleared cells touch it.
  function frontier(cells, adjacent, start) {
    const seen = new Set([start]);
    const pending = [start], next = [];
    for (const i of pending) {
      for (const j of adjacent[i]) {
        if (seen.has(j)) continue;
        seen.add(j);
        if (cells[j].cleared) pending.push(j);
        else next.push(j);
      }
    }
    return next.sort((a, b) => a - b);
  }

  // Encode (known shrouds, fog, new rooms) in base n. Each component
  // is < n for a simple path. Positive edges keep the predecessor graph acyclic.
  function solve({ cells, size, open }, allowFog = false) {
    if (open) return null;
    const n = cells.length, end = n - 1;
    const adjacent = cells.map((_, i) => neighbors(i, size));
    const dist = Array(n).fill(Infinity), prev = cells.map(() => []);
    const ways = Array(n).fill(0), done = new Set();
    dist[0] = 0;
    ways[0] = 1;
    while (!done.has(end)) {
      let best = Infinity, i;
      for (let j = 0; j < n; j++) {
        if (!done.has(j) && dist[j] < best) {
          i = j;
          best = dist[j];
        }
      }
      if (i === undefined) return null;
      done.add(i);
      if (i === end) break;
      for (const j of frontier(cells, adjacent, i)) {
        const cell = cells[j];
        if (cell.rate === 0 || (cell.unknown && !allowFog)) continue;
        const cost = best + 1 + (cell.skip ? n * n : 0) + (cell.unknown ? n : 0);
        if (cost < dist[j]) {
          dist[j] = cost;
          prev[j] = [];
          ways[j] = 0;
        }
        if (cost === dist[j]) {
          prev[j].push(i);
          ways[j] += ways[i];
        }
      }
    }

    // Backtrack only the optimal DAG. Indexing a single path does not
    // require materializing thousands of complete paths in a foggy grid.
    const union = new Set([end]);
    for (const i of union) for (const j of prev[i]) if (j !== 0) union.add(j);
    function path(index) {
      if (!Number.isInteger(index) || index < 0 || index >= ways[end]) return [];
      const result = [];
      let i = end;
      while (i !== 0) {
        result.push(i);
        for (const j of prev[i]) {
          if (index < ways[j]) {
            i = j;
            break;
          }
          index -= ways[j];
        }
      }
      return result.reverse();
    }
    return {
      cost: Math.floor(dist[end] / (n * n)), fog: Math.floor(dist[end] / n) % n,
      total: ways[end], union: [...union], path,
    };
  }

  function plan(board) {
    if (board.unclassified || board.open) return { routes: null, estimated: false };
    const routes = solve(board) ?? solve(board, true);
    return { routes, estimated: !!routes?.fog };
  }

  function withDraft(draft, message) {
    // Refresh the time in an otherwise identical share without duplicating it.
    const suffix = /，本次用时 (?:\d+[ydhms] )*\d+[ydhms]$/;
    const base = message.replace(suffix, '');
    const previous = draft.trimEnd().replace(suffix, '');
    let value = draft;
    if (base.startsWith('【迷宫】') && previous.endsWith(base)) {
      value = previous.slice(0, -base.length) + message;
    } else if (!draft.trimEnd().endsWith(message)) {
      value += (draft && !/\s$/.test(draft) ? ' ' : '') + message;
    }
    return new TextEncoder().encode(value).length <= 400 ? value : null;
  }

  // Some userscript sandboxes expose rendered HTML but not the game's React
  // instances. Keep the fallback scoped to the active map and its own footer.
  function visibleRun(grid, nodes, size) {
    const tab = grid.closest('[class*="LabyrinthPanel_labyrinthTab"]');
    const label = tab?.querySelector('[class*="LabyrinthPanel_buttonsSection"] [class*="LabyrinthPanel_label"]');
    const nums = label?.textContent.match(/\d+/g)?.map(Number);
    const items = tab?.querySelectorAll('[class*="LabyrinthPanel_suppliesGrid"] [class*="Item_item__"]');
    if (!nums || nums.length !== 3 || !items?.length) return null;
    const [currentFloor, remainingTreasureRooms, totalTreasureRooms] = nums;
    const run = { currentFloor, remainingTreasureRooms, totalTreasureRooms, roomData: [] };
    for (const item of items) {
      const href = item.querySelector('use')?.getAttribute('href');
      const id = href?.match(/#((?:basic|advanced|expert)_(torch|shroud|beacon))$/);
      const amount = item.querySelector('[class*="Item_count"]')?.textContent.trim();
      if (!id || !/^\d+$/.test(amount)) return null;
      run[id[2] + 'ItemHrid'] = '/items/' + id[1];
      run[id[2] + 'Count'] = Number(amount);
    }
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const level = node.querySelector('[class*="LabyrinthPanel_roomLevel"]');
      const icon = node.querySelector('use')?.getAttribute('href')?.split('#').pop();
      let room = {};
      if (node.className.includes('LabyrinthPanel_clearedRoom')) room.isCleared = true;
      else if (level) {
        room.roomType = node.querySelector('use')?.getAttribute('href')?.includes('combat_monsters') ? 'combat' : 'skilling';
        room.recommendedLevel = Number(level.textContent.match(/\d+/)?.[0]);
        room.skip = level.className.includes('LabyrinthPanel_roomLevelWarning');
      } else if (icon === 'loot') room.roomType = 'treasure';
      else if (i === nodes.length - 1) room.roomType = 'descend';
      if (i % size === 0) run.roomData.push([]);
      run.roomData.at(-1).push(room);
    }
    return run;
  }

  // Use the loot panel's own read-only refresh, only on a share click.
  // The game replaces lootLog asynchronously when the server replies.
  const lastRequest = new WeakMap();
  async function readDuration(start, source, timeout = 2000) {
    if (!start || !source) return null;
    try {
      const before = source.read();
      const now = Date.now();
      const last = lastRequest.get(source.owner);
      if (last && last.start === start && now - last.time < 5000) {
        return before === last.before ? null : runDuration(start, before);
      }
      lastRequest.set(source.owner, { time: now, start, before });
      source.refresh();
      let logs = source.read();
      while (logs === before && Date.now() - now < timeout) {
        await new Promise(resolve => setTimeout(resolve, 50));
        logs = source.read();
      }
      return logs === before ? null : runDuration(start, logs);
    } catch {
      // Don't silently publish an old time if the server didn't respond.
      return null;
    }
  }

  const gridSelector = '[class*="LabyrinthPanel_roomGrid"]';

  // The Node test suite imports the same code that runs in the userscript.
  if (typeof document === 'undefined') {
    module.exports = { snapshot, shareText, successPercent, solve, plan, withDraft, visibleRun,
      runStart, runDuration, formatDuration, readDuration, getPanel };
    return;
  }

  const chatSelector = 'input[class*="Chat_chatInput__"], [class*="Chat_chatInputContainer"] form input[type="text"]';
  const barId = 'thulium-lab-helper';

  function findFiber(grid) {
    // React attaches its component pointers in the game's JS context.
    // A userscript wrapper can show the same HTML without those pointers.
    const doc = typeof unsafeWindow !== 'undefined' ? unsafeWindow.document : grid.ownerDocument;
    const map = doc?.querySelector?.(gridSelector) ?? grid;
    for (let node = map; node; node = node.parentElement) {
      const key = Object.getOwnPropertyNames(node).find(k => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance'));
      if (key && node[key]) return node[key];
    }
    const root = doc?.getElementById('root')?._reactRootContainer;
    const queue = [root?.current ?? root?._internalRoot?.current];
    for (let i = 0; i < queue.length && i < 1000; i++) {
      const fiber = queue[i];
      if (fiber?.stateNode?.state?.characterLabyrinth) return fiber;
      if (fiber?.child) queue.push(fiber.child);
      if (fiber?.sibling) queue.push(fiber.sibling);
    }
    return null;
  }

  // Read current instance props, since the DOM's saved fiber may be the
  // alternate from an earlier React render.
  function getPanel(grid, includeLoot = false) {
    let run, panel, source;
    for (let fiber = findFiber(grid); fiber; fiber = fiber.return) {
      const instance = fiber.stateNode;
      run ??= instance?.props?.characterLabyrinth ?? instance?.state?.characterLabyrinth;
      if (instance?.props?.characterLabyrinth && typeof instance.wouldRoomBeSkipped === 'function') {
        panel = instance;
        run = instance.props.characterLabyrinth;
        if (!includeLoot) break;
      }
      if (includeLoot && typeof instance?.props?.getLootLogHandler === 'function') {
        source = { owner: instance, read: () => instance.props.lootLog, refresh: () => instance.props.getLootLogHandler() };
        break;
      }
      if (includeLoot && typeof instance?.handleGetLootLog === 'function') {
        source = { owner: instance, read: () => instance.state.lootLog, refresh: () => instance.handleGetLootLog() };
        break;
      }
    }
    return { run, panel, source };
  }

  function readGrid(grid) {
    const nodes = [...grid.querySelectorAll('[data-room-x][data-room-y]')];
    const size = Math.sqrt(nodes.length);
    if (!Number.isInteger(size) || size < 4 || size > 8) return null;
    const cells = new Map();
    for (const node of nodes) {
      const x = Number(node.dataset.roomX), y = Number(node.dataset.roomY);
      if (![x, y].every(v => Number.isInteger(v) && v >= 0 && v < size)) return null;
      cells.set(y * size + x, node);
    }
    if (cells.size !== nodes.length) return null;
    const { run, panel } = getPanel(grid);
    const ordered = nodes.map((_, i) => cells.get(i));
    if (!Array.isArray(run?.roomData) || !run.roomData.length) {
      const board = snapshot(visibleRun(grid, ordered, size), size, room => room.skip);
      return board ? { board, nodes: ordered } : null;
    }
    // The panel uses this exact comparison to color levels. It accounts for
    // effective skill/combat levels, supply crates and per-room thresholds.
    const board = snapshot(run, size, (room, i) => {
      if (panel) return panel.wouldRoomBeSkipped(room);
      const level = cells.get(i).querySelector('[class*="LabyrinthPanel_roomLevel"]');
      return level ? level.className.includes('LabyrinthPanel_roomLevelWarning') : null;
    });
    return board ? { board, nodes: ordered } : null;
  }

  async function fillChat(message) {
    // The game unmounts the input while chat is collapsed.
    const expand = document.querySelector('[class*="GamePage_chatCollapsed"] [class*="GamePage_chatPanel"] [class*="TabsComponent_expandCollapseButton"]');
    if (expand) {
      expand.click();
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    const input = [...document.querySelectorAll(chatSelector)].find(el =>
      !el.disabled && !el.readOnly && el.getClientRects().length);
    if (!input) return '请展开聊天框后重试，或复制下方文字';
    const value = withDraft(input.value, message);
    if (!value) return '加上草稿会超出聊天长度，请复制下方文字';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (input.value !== value) return '未能完整填入，请复制下方文字';
    input.focus({ preventScroll: true });
    input.setSelectionRange(value.length, value.length);
    return '';
  }

  const style = document.createElement('style');
  style.textContent = `
    #${barId} {
      display:flex; flex-wrap:wrap; gap:5px 10px; align-items:center; justify-content:center;
      flex:none; width:fit-content; max-width:100%; box-sizing:border-box; align-self:center;
      padding:4px 8px; font-size:var(--font-size-sm,13px); line-height:1.4;
      background:var(--color-midnight-600,#202c4c); color:var(--color-text-primary,#e4edff);
      border-radius:5px;
    }
    #${barId} [hidden] {display:none!important}
    #${barId} button {
      font:inherit; font-weight:600; background:var(--color-midnight-400,#35466d); color:inherit;
      border:1px solid #829bca66; cursor:pointer; padding:2px 7px; border-radius:4px;
    }
    #${barId} button:hover {filter:brightness(1.2)}
    #${barId} button[data-share] {background:#286459; color:#edfffa; border-color:#7ad6c380}
    #${barId} [data-nav] {display:flex; align-items:center; gap:3px}
    #${barId} [data-note] {flex-basis:100%; text-align:center}
    #${barId} textarea {width:100%; resize:vertical; font:inherit; padding:3px}
    [data-tlh-route] {--tlh:#5de4c0; outline:2px solid var(--tlh); outline-offset:-2px}
    [data-tlh-route="skip"] {--tlh:#ffb454}
    [data-tlh-route="fog"] {--tlh:#b6bdf0; outline-style:dashed}
    [data-tlh-route][data-tlh-step]::before {
      content:attr(data-tlh-step); position:absolute; right:1px; bottom:1px; z-index:2;
      pointer-events:none; background:var(--tlh); color:#101f33; font:bold 11px/14px sans-serif;
      border-radius:4px 0 2px 0; min-width:14px; text-align:center;
    }
  `;
  document.head.append(style);

  function makeBar() {
    const bar = document.createElement('div');
    bar.id = barId;
    bar.innerHTML = `
      <button type="button" data-share title="填入当前聊天框，需手动发送">分享进度</button>
      <span data-summary title="按自动化等级设置计算。先省斗篷，再减少要进入的房间数。"></span>
      <span data-nav>
        <button type="button" data-prev aria-label="上一条路线">‹</button>
        <button type="button" data-all title="点击切换单条和全部路线"></button>
        <button type="button" data-next aria-label="下一条路线">›</button>
      </span>
      <button type="button" data-toggle>隐藏路线</button>
      <span data-legend><span style="color:#5de4c0">■ 可走</span>　<span style="color:#ffb454">■ 斗篷</span></span>
      <div data-note hidden role="status"></div>
      <textarea readonly rows="2" hidden aria-label="迷宫分享文字"></textarea>`;
    const find = selector => bar.querySelector(selector);
    const note = find('[data-note]'), fallback = find('textarea');
    const share = find('[data-share]');
    share.onclick = async () => {
      const { grid } = view;
      const { run, source } = getPanel(grid, true);
      const start = runStart(run);
      share.disabled = true;
      share.textContent = '读取用时…';
      let duration = null;
      try {
        duration = await readDuration(start, source);
      } finally {
        share.disabled = false;
        share.textContent = '分享进度';
      }
      if (!bar.isConnected || view?.grid !== grid || !grid.isConnected) return;
      const data = runStart(getPanel(grid).run) === start && readGrid(grid);
      const message = data && shareText(data.board, duration);
      const error = message ? await fillChat(message) : '迷宫数据正在更新，请稍后重试';
      if (!bar.isConnected) return;
      note.textContent = error || (duration == null ? '未读到本次用时，' : '') + '已填入聊天框，请确认频道后手动发送';
      note.hidden = false;
      fallback.hidden = !error || !message;
      fallback.value = fallback.hidden ? '' : message;
      if (!fallback.hidden) fallback.select();
      clearTimeout(view.noticeTimer);
      if (!error) view.noticeTimer = setTimeout(() => { note.hidden = true; }, 3500);
    };
    find('[data-prev]').onclick = () => cycle(-1);
    find('[data-next]').onclick = () => cycle(1);
    find('[data-all]').onclick = () => {
      view.index = view.index === null ? 0 : null;
      draw();
    };
    find('[data-toggle]').onclick = () => {
      view.hidden = !view.hidden;
      draw();
    };
    return bar;
  }

  let view;
  function cycle(delta) {
    const total = view.routes.total;
    const current = view.index ?? (delta > 0 ? -1 : 0);
    view.index = (current + delta + total) % total;
    draw();
  }

  function clearMarks(nodes) {
    for (const node of nodes) {
      node.removeAttribute('data-tlh-route');
      node.removeAttribute('data-tlh-step');
    }
  }

  function draw() {
    const { board, nodes, bar, routes, estimated, hidden, index } = view;
    const find = selector => bar.querySelector(selector);
    clearMarks(nodes);
    find('[data-nav]').hidden = hidden || !routes || routes.total <= 1;
    find('[data-toggle]').hidden = !routes;
    find('[data-toggle]').textContent = hidden ? '显示路线' : '隐藏路线';
    find('[data-legend]').hidden = hidden || !routes;
    const summary = find('[data-summary]');
    if (!routes) {
      summary.textContent = board.open ? '出口已开' : board.unclassified ?
        '未读到自动化设置' : '当前斗篷无法打通路线';
      return;
    }
    const single = index !== null || routes.total === 1;
    const path = single ? routes.path(index ?? 0) : routes.union;
    find('[data-all]').textContent = single ? `${(index ?? 0) + 1} / ${routes.total}` :
      `${estimated ? '候选' : '全部'} ${routes.total} 条`;
    const info = [`${estimated ? '已知需' : '最少'} ${routes.cost} 件斗篷`];
    if (estimated) info.push(`另有 ${routes.fog} 格未知`);
    if (routes.cost > board.stock) info.push(`缺 ${routes.cost - board.stock} 件`);
    if (path.some(i => board.cells[i].rate != null && board.cells[i].rate < 100)) {
      info.push('斗篷可能失败');
    }
    summary.textContent = info.join(' · ');
    if (hidden) return;
    path.forEach((i, step) => {
      const cell = board.cells[i];
      if (cell.unknown && !single) return;
      nodes[i].dataset.tlhRoute = cell.unknown ? 'fog' : cell.skip ? 'skip' : 'walk';
      if (single) nodes[i].dataset.tlhStep = step + 1;
    });
  }

  // Poll only the mounted map. Also catches updates that change only props
  // (settings, inventory or active character) and leave the DOM intact.
  function refresh() {
    const grid = document.querySelector(gridSelector);
    if (view && (grid !== view.grid || !view.bar.isConnected)) {
      clearTimeout(view.noticeTimer);
      clearMarks(view.nodes);
      view.bar.remove();
      view = null;
    }
    if (!grid) return;
    const data = readGrid(grid);
    if (!view) {
      const bar = makeBar();
      const container = grid.closest('[class*="LabyrinthPanel_gridContainer"]') || grid;
      container.before(bar);
      view = { grid, bar, nodes: [], hidden: false };
    }
    if (!data) {
      if (view.key !== null) {
        clearMarks(view.nodes);
        view.key = null;
        for (const child of view.bar.children) child.hidden = true;
        const summary = view.bar.querySelector('[data-summary]');
        summary.hidden = false;
        summary.textContent = '迷宫路线和分享暂未读到本层数据';
      }
      return;
    }
    const { board, nodes } = data;
    const key = JSON.stringify(board);
    if (key === view.key && nodes.every((node, i) => node === view.nodes[i])) return;
    clearMarks(view.nodes);
    Object.assign(view, data, plan(board), { key, index: null });
    view.bar.querySelector('[data-share]').hidden = false;
    view.bar.querySelector('[data-note]').hidden = true;
    view.bar.querySelector('textarea').hidden = true;
    draw();
  }

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 650);
})();
