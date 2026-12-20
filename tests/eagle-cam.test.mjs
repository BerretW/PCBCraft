import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_EAGLE_CAM_BYTES, validateEagleCamFile } from '../src/engine/eagleCam.ts';

test('accepts a modern EAGLE CAM job without discarding unknown settings', () => {
  const content = '\ufeff' + JSON.stringify({
    type: 'EAGLE CAM job',
    units: 'metric',
    outputs: [{
      output_type: 'gerber',
      outputs: [{ layers: [1, 17, 18], advanced_options: { mirror: false }, future_option: 'keep' }],
    }],
    custom: { nested: [1, 'value'] },
  });
  assert.doesNotThrow(() => validateEagleCamFile(content));
  assert.equal(JSON.parse(content.slice(1)).outputs[0].outputs[0].future_option, 'keep');
});

test('rejects invalid JSON, non-CAM JSON, and oversized files', () => {
  assert.throws(() => validateEagleCamFile('[CAM Processor]'), /JSON/);
  assert.throws(() => validateEagleCamFile('{"type":"other","outputs":[]}'), /CAM úlohu/);
  assert.throws(() => validateEagleCamFile('{"type":"EAGLE CAM job","outputs":{}}'), /CAM úlohu/);
  assert.throws(() => validateEagleCamFile(' '.repeat(MAX_EAGLE_CAM_BYTES + 1)), /příliš velký/);
});
