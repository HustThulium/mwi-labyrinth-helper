'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshot, shareText, successPercent, plan, withDraft, visibleRun } = require('../mwi-labyrinth-helper.user.js');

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
