'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshot, shareText, successPercent, plan, withDraft, visibleRun,
  runStart, runDuration, formatDuration, readDuration, getPanel } = require('../mwi-labyrinth-helper.user.js');

function fixture(rows, opts = {}, skip = r => r.recommendedLevel >= 80) {
  const types = { '.':'start', t:'treasure', e:'descend', x:'combat', s:'skilling', c:'combat', b:'combat' };
  const run = {
    isActive: true, currentFloor: rows.length - 3, remainingTreasureRooms: 0,
    torchCount: 85, torchItemHrid: '/items/basic_torch', shroudCount: 9, shroudItemHrid: '/items/basic_shroud',
    beaconCount: 7, beaconItemHrid: '/items/expert_beacon',
    roomData: rows.map(row => Array.from(row, k => k === '?' ? {} : {
      roomType: '/labyrinth_room_types/' + types[k],
      isCleared: k === '.', recommendedLevel: k === 'x' ? 80 : k === 'b' ? 110 : 40,
    })),
    ...opts,
  };
  return snapshot(run, rows.length, skip);
}

test('进度按通关格数统计，含入口，不计仅揭示的房间，保留零值', () => {
  const board = fixture(['..xt','s??c','????','???e'], { shroudCount:0, shroudItemHrid:'/items/advanced_shroud' });
  assert.equal(shareText(board), '【迷宫】第1层，剩余宝箱0个，已探索2/16格，出口未开，基础火把×85，进阶斗篷×0，专家探照灯×7');
});

test('出口必须通关才算已开，未带道具单独标出', () => {
  const b = fixture(['.sss','ssss','ssss','sss.'], { beaconItemHrid:'', beaconCount:0 });
  assert.match(shareText(b), /已探索2\/16格，出口已开.*探照灯×0（未带）/);
  assert.equal(plan(b).routes, null);
});

test('第十层实机页面结构：无 React 实例也能解析品质、数量和等级警告', () => {
  const icon = ref => ({ getAttribute: name => name === 'href' ? '/static/media/' + ref : null });
  const items = [['basic_torch',85],['expert_shroud',9],['expert_beacon',7]].map(([id, amount]) => ({
    querySelector: sel => sel === 'use' ? icon('items_sprite.svg#' + id) : { textContent: String(amount) },
  }));
  const tab = {
    querySelector: () => ({textContent: '第 10 层 (宝藏: 6 / 6)'}),
    querySelectorAll: () => items,
  };
  const nodes = Array.from({length:64}, (_, i) => ({
    className: i === 0 ? 'LabyrinthPanel_clearedRoom__ljpjJ' : 'LabyrinthPanel_fogRoom__3mk6e',
    querySelector(sel) {
      if (i !== 1 && i !== 8) return null;
      if (sel === 'use') return icon('combat_monsters_sprite.svg#' + (i === 1 ? 'salamander' : 'giant_mantis'));
      return {
        textContent: i === 1 ? 'Lv.218' : 'Lv.220',
        className: 'LabyrinthPanel_roomLevel__I5WD9 ' + (i === 8 ? 'LabyrinthPanel_roomLevelWarning__3zseQ' : ''),
      };
    },
  }));
  const run = visibleRun({closest: () => tab}, nodes, 8);
  assert.deepEqual(run.roomData[0][1], {roomType:'combat',recommendedLevel:218,skip:false});
  assert.deepEqual(run.roomData[1][0], {roomType:'combat',recommendedLevel:220,skip:true});
  const b = snapshot(run, 8, room => room.skip);
  assert.equal(shareText(b), '【迷宫】第10层，剩余宝箱6个，已探索1/64格，出口未开，基础火把×85，专家斗篷×9，专家探照灯×7');
  const { routes, estimated } = plan(b);
  assert.ok(estimated);
  assert.equal(routes.cost, 0);
  assert.equal(routes.fog, 12);
  assert.equal(routes.total, 1716);
  assert.ok(!routes.union.includes(8));
  const distinct = new Set();
  for (let i = 0; i < routes.total; i++) {
    const path = routes.path(i);
    assert.equal(path[0], 1);
    assert.equal(path.at(-1), 63);
    assert.equal(path.filter(j => b.cells[j].unknown).length, 12);
    distinct.add(path.join());
  }
  assert.equal(distinct.size, 1716);
});

test('并列路线全部可索引，地图不允许斜走或越界换行', () => {
  const r = plan(fixture(['.sss','ssss','ssss','ssse'])).routes;
  assert.equal(r.total, 20);
  assert.equal(new Set(Array.from({length:r.total}, (_, i) => r.path(i).join())).size, 20);
  assert.equal(r.union.length, 15);
  for (let i=0; i<r.total; i++) {
    const path = [0, ...r.path(i)];
    assert.equal(path.length, 7);
    assert.equal(path.at(-1), 15);
    path.slice(1).forEach((v, j) => assert.ok(v-path[j]===4 || v-path[j]===1 && v%4!==0));
  }
});

test('自动化阈值改变后，战斗与生活房间重新分类，宝箱和出口不消耗斗篷', () => {
  const map = ['.txs','bbbb','bbbb','bbbe'];
  const a = plan(fixture(map, {}, r => r.recommendedLevel >= 40)).routes;
  assert.equal(a,null);
  const b = plan(fixture(map, {}, () => false)).routes;
  assert.equal(b.cost,0);
  const c = plan(fixture(['.txs','bbbs','bbbs','bbbe'], {}, r => r.recommendedLevel >= 40)).routes;
  assert.equal(c.cost,4);
  assert.deepEqual(c.path(0), [1,2,3,7,11,15]);
});

test('允许绕路以节省斗篷，且同消耗时只留最短路径', () => {
  const b = fixture(['.xsss','sxsss','sssss','xxxxx','sssse']);
  const r = plan(b).routes;
  assert.equal(r.cost,1);
  assert.ok(!r.union.includes(1));
  assert.ok(!r.union.includes(4));
  assert.equal(r.path(0).length,8);
  const detour = plan(fixture(['.sssx','xxxsx','xsssx','xsxxx','xssse'])).routes;
  assert.equal(detour.cost,0);
  assert.equal(detour.path(0).length,12);
});

test('已清区域只算一次，同一个行动不会因为有多个入口被重复计数', () => {
  const r = plan(fixture(['..bb','.s.b','bb.b','bb.e'])).routes;
  assert.equal(r.total,1);
  assert.deepEqual(r.path(0), [5,15]);
});

test('有完整可见路线时优先显示，斗篷用尽仍计算缺口', () => {
  const result = plan(fixture(['.xss','???s','???s','???e'], {shroudCount:0}));
  assert.equal(result.estimated,false);
  assert.equal(result.routes.cost,1);
  assert.equal(result.routes.total,1);
});

test('跳过且斗篷成功率为零时无法通过，正常挑战房不受斗篷等级限制', () => {
  assert.equal(successPercent('/items/basic_shroud', 50),100);
  assert.equal(successPercent('/items/basic_shroud', 99),2);
  assert.equal(successPercent('/items/advanced_shroud', 150),0);
  assert.equal(successPercent('/items/expert_shroud', 220),100);
  const map = ['.bbb','bbbb','bbbb','bbbe'];
  assert.equal(plan(fixture(map)).routes,null);
  assert.equal(plan(fixture(map,{},()=>false)).routes.cost,0);
  assert.equal(plan(fixture(map,{},()=>null)).routes,null);
});

test('聊天输入保留草稿，避免重复，按 UTF-8 字节数防截断', () => {
  assert.equal(withDraft('/w 玩家 ', '进度'),'/w 玩家 进度');
  assert.equal(withDraft('原文', '进度'),'原文 进度');
  assert.equal(withDraft('原文 进度', '进度'),'原文 进度');
  assert.equal(withDraft('牛'.repeat(132),'格').length,134);
  assert.equal(withDraft('牛'.repeat(133),'格'),null);
});

test('未进入迷宫或楼层切换中不读旧图', () => {
  assert.equal(snapshot(null,4),null);
  assert.equal(fixture(['.sss','ssss','ssss','ssse'],{currentFloor:2}), null);
  assert.equal(fixture(['.sss','ssss','ssss','ssse'],{isActive:false}), null);
});

const startTime = '2026-12-19T14:18:32+08:00';
const start = Date.parse(startTime);
const explore = {
  actionHrid: '/actions/labyrinth/explore', startTime,
  endTime: '2026-12-19T15:20:09+08:00', totalActiveMillis: 3697000,
};

test('分享带掉落页同格式用时，忽略平均每次用时，保留零秒', () => {
  const board = fixture(['.sss','ssss','ssss','ssse']);
  const duration = runDuration(runStart({startedAt:startTime}), [{...explore, actionCount:115}]);
  assert.equal(duration, 3697000);
  assert.equal(shareText(board, duration), shareText(board) + '，本次用时 1h 1m 37s');
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(60000), '1m');
  assert.equal(formatDuration(86400999), '1d');
  assert.equal(formatDuration(90123999), '1d 1h 2m 3s');
  assert.ok(Buffer.byteLength(shareText(board, duration)) < 400);
});

test('优先使用累计活动毫秒，否则按记录起止时间计算，排除暂停间隔和上一局', () => {
  const segments = [
    {...explore, startTime:'2026-12-18T14:18:32+08:00'},
    {...explore, totalActiveMillis:120000},
    {...explore, totalActiveMillis:119000},
    {...explore, actionHrid:'/actions/combat/example'},
    {...explore, startTime:'2026-12-19T15:25:00+08:00', endTime:'2026-12-19T15:25:32+08:00', totalActiveMillis:0},
  ];
  assert.equal(runDuration(start, segments), 152000);
  assert.equal(runDuration(start, [{...explore, totalActiveMillis:undefined}]), 3697000);
  assert.equal(runDuration(start, [{...explore, totalActiveMillis:7000, endTime:null}]), 7000);
});

test('无法确认本次迷宫或记录无效时仍允许分享，且不附加臆测用时', () => {
  const board = fixture(['.sss','ssss','ssss','ssse']);
  for (const absent of [null, '0001-01-01T00:00:00Z', 'bad', undefined]) {
    assert.equal(runDuration(runStart({startedAt:absent}), [explore]), null);
  }
  assert.equal(runDuration(start + 86400000, [explore]), null);
  assert.equal(runDuration(start, [null, {}, {...explore, totalActiveMillis:0, endTime:'bad'}]), null);
  assert.equal(shareText(board, runDuration(start, [])), shareText(board));
});

test('重复分享仅更新用时，保留聊天前缀', () => {
  const board = fixture(['.sss','ssss','ssss','ssse']);
  const original = '/w 玩家 ' + shareText(board, 3697000);
  assert.equal(withDraft(original, shareText(board, 3700000)), '/w 玩家 ' + shareText(board, 3700000));
  assert.equal(withDraft('/w 玩家 ' + shareText(board), shareText(board, 0)), '/w 玩家 ' + shareText(board, 0));
});

test('点击时从地图上层组件刷新掉落记录，等异步响应，连续点击不重复请求', async () => {
  let requests = 0;
  const run = {startedAt:startTime};
  const panel = {props:{characterLabyrinth:run},wouldRoomBeSkipped:()=>false};
  const main = {props:{
    lootLog:[{...explore,totalActiveMillis:1000}],
    getLootLogHandler() {
      requests++;
      setTimeout(() => {main.props = {...main.props, lootLog:[explore]};}, 5);
    },
  }};
  const grid = {__reactFiber$test:{stateNode:panel,return:{stateNode:main}}};
  assert.equal(getPanel(grid).source, undefined);
  const ctx = getPanel(grid, true);
  assert.equal(ctx.run, run);
  assert.equal(await readDuration(start, ctx.source), 3697000);
  assert.equal(await readDuration(start, getPanel(grid,true).source), 3697000);
  assert.equal(requests,1);
});

test('脚本隔离环境只有地图 HTML 时，从游戏页面重新定位地图并读取本次用时', async t => {
  const run = {startedAt:'2026-12-19T06:18:28.305Z'};
  const game = {state:{characterLabyrinth:run,lootLog:[]},handleGetLootLog() {
    this.state.lootLog = [{
      actionHrid:'/actions/labyrinth/explore', startTime:'2026-12-19T06:18:32.039383148Z',
      totalActiveMillis:5434184, actionCount:157,
    }];
  }};
  const grid = {ownerDocument:{querySelector:()=>null,getElementById:()=>null}};
  assert.equal(getPanel(grid,true).source, undefined);
  t.after(() => { delete globalThis.unsafeWindow; });
  globalThis.unsafeWindow = {document:{querySelector(selector) {
    assert.match(selector, /LabyrinthPanel_roomGrid/);
    return {__reactFiber$test:{stateNode:game}};
  }}};
  const {run:active, source} = getPanel(grid,true);
  assert.equal(active, run);
  const duration = await readDuration(runStart(active),source);
  assert.equal(duration,5434184);
  assert.equal(formatDuration(duration),'1h 30m 34s');
});

test('地图自身没有组件标记时，识别父元素的非枚举标记和游戏根组件', async () => {
  const run = {startedAt:startTime};
  const game = {state:{characterLabyrinth:run, lootLog:[]},handleGetLootLog() {
    this.state.lootLog = [explore];
  }};
  const fiber = {stateNode:game};
  const parentElement = Object.defineProperty({}, '__reactFiber$test', {value:fiber});
  const current = {child:{sibling:fiber}};
  for (const grid of [
    {parentElement},
    {ownerDocument:{getElementById:()=>({_reactRootContainer:{current}})}},
    {ownerDocument:{getElementById:()=>({_reactRootContainer:{_internalRoot:{current}}})}},
  ]) {
    const {run:active, source} = getPanel(grid, true);
    assert.equal(active, run);
    assert.equal(await readDuration(start, source),3697000);
  }
  assert.equal(getPanel({}, true).source, undefined);
});

test('刷新失败或超时不误用旧缓存，稍后收到本次记录时仍可读取', async () => {
  const game = {state:{lootLog:[explore]},handleGetLootLog() {}};
  const {source} = getPanel({__reactFiber$test:{stateNode:game}}, true);
  assert.equal(await readDuration(start, source, 0), null);
  assert.equal(await readDuration(start, source), null);
  game.state.lootLog = [{...explore,totalActiveMillis:3798000}];
  assert.equal(await readDuration(start, source),3798000);
  assert.equal(await readDuration(start, {owner:{},read:()=>[explore], refresh(){throw Error('断线');}}),null);
  assert.equal(await readDuration(start, undefined), null);
});
