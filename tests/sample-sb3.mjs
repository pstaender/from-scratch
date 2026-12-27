import { strToU8, zipSync } from 'fflate';

/** A small hand-written .sb3 that touches the parts of the format we read. */
export function sampleSb3() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#3a6fc8"/></svg>';
  const block = (opcode, next, parent, inputs = {}, fields = {}, extra = {}) => ({ opcode, next, parent, inputs, fields, shadow: false, topLevel: parent === null, ...(parent === null ? { x: 100, y: 50 } : {}), ...extra });
  const costume = { name: 'one', assetId: 'aa', md5ext: 'aa.svg', dataFormat: 'svg', bitmapResolution: 1, rotationCenterX: 20, rotationCenterY: 10 };
  const base = { broadcasts: {}, comments: {}, currentCostume: 0, costumes: [costume], sounds: [], volume: 100 };
  const project = {
    targets: [
      { ...base, isStage: true, name: 'Stage', variables: { v1: ['total points', 7] }, lists: {}, blocks: {}, layerOrder: 0 },
      {
        ...base, isStage: false, name: 'Walker', layerOrder: 1, visible: true, x: 12, y: -8, size: 80, direction: 45, draggable: false, rotationStyle: 'left-right',
        variables: {}, lists: { l1: ['bag', ['a', 2]] },
        comments: {
          c1: { blockId: 'b2', x: 0, y: 0, width: 200, height: 200, minimized: false, text: 'jump twice' },
          c2: { blockId: null, x: 300, y: 10, width: 200, height: 100, minimized: false, text: 'free note' },
        },
        blocks: {
          b1: block('event_whenflagclicked', 'b2', null),
          b2: block('control_repeat', 'b5', 'b1', { TIMES: [1, [6, '2']], SUBSTACK: [2, 'b3'] }),
          b3: block('procedures_call', null, 'b2', { i1: [1, [10, '5']], i2: [2, 'b4'] }, {}, { mutation: { tagName: 'mutation', children: [], proccode: 'leap %s %b', argumentids: '["i1","i2"]', warp: 'true' } }),
          b4: block('sensing_mousedown', null, 'b3'),
          b5: block('music_playDrumForBeats', 'b6', 'b2'),
          b6: block('data_setvariableto', 'b7', 'b5', { VALUE: [3, [12, 'total points', 'v1'], [10, '0']] }, { VARIABLE: ['total points', 'v1'] }),
          b7: block('motion_goto', 'b9', 'b6', { TO: [1, 'b8'] }),
          b8: block('motion_goto_menu', null, 'b7', {}, { TO: ['_mouse_', null] }, { shadow: true }),
          b9: block('sound_seteffectto', null, 'b7', { VALUE: [1, [4, '30']] }, { EFFECT: ['PAN', null] }),
          d1: block('procedures_definition', 'd4', null, { custom_block: [1, 'd2'] }, {}, { y: 600 }),
          d2: block('procedures_prototype', null, 'd1', { i1: [1, 'd3'] }, {}, { shadow: true, mutation: { tagName: 'mutation', children: [], proccode: 'leap %s %b', argumentids: '["i1","i2"]', argumentnames: '["how far","twice"]', argumentdefaults: '["",""]', warp: 'true' } }),
          d3: block('argument_reporter_string_number', null, 'd2', {}, { VALUE: ['how far', null] }, { shadow: true }),
          d4: block('motion_changeyby', null, 'd1', { DY: [3, 'd5', [4, '10']] }),
          d5: block('argument_reporter_string_number', null, 'd4', {}, { VALUE: ['how far', null] }),
          e1: [12, 'total points', 'v1', 400, 900],
        },
      },
    ],
    monitors: [{ id: 'v1', mode: 'default', opcode: 'data_variable', params: { VARIABLE: 'total points' }, spriteName: null, value: 7, x: 5, y: 5, visible: true }],
    extensions: ['music'],
    meta: { semver: '3.0.0' },
  };
  return zipSync({ 'project.json': strToU8(JSON.stringify(project)), 'aa.svg': strToU8(svg) });
}
