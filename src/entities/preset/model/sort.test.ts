import { describe, expect, it } from 'vitest';
import { defaults, type Preset } from '@/shared/model/preferences';
import { sortPresets } from './sort';
import { PresetStore } from './store';
import { memoryStorage } from '../../../../tests/helpers/storage';

describe('user preset ordering', () => {
  it('sorts dates and Korean names without changing stored order, including tied timestamps', () => {
    const presets: Preset[] = ['나무', '가을', '다락'].map((name, i) => ({
      id: String(i),
      name,
      description: '',
      isDefault: false,
      createdAt: i === 0 ? 1 : 2,
      settings: defaults,
    }));
    expect(sortPresets(presets, 'newest').map((p) => p.name)).toEqual(['다락', '가을', '나무']);
    expect(sortPresets(presets, 'oldest').map((p) => p.name)).toEqual(['나무', '가을', '다락']);
    expect(sortPresets(presets, 'name').map((p) => p.name)).toEqual(['가을', '나무', '다락']);
    expect(presets.map((p) => p.id)).toEqual(['0', '1', '2']);
  });
  it('keeps ordering local and leaves existing preset/settings documents untouched', async () => {
    const db = memoryStorage();
    const first = new PresetStore(db.port);
    await first.initialize();
    await first.save('내 설정', '설명', defaults);
    const before = structuredClone(db.syncData);
    expect(first.getSnapshot().sortOrder).toBe('newest');
    await first.setSortOrder('name');
    const second = new PresetStore(db.port);
    await second.initialize();
    expect(second.getSnapshot().sortOrder).toBe('name');
    await second.setSortOrder('oldest');
    expect(first.getSnapshot().sortOrder).toBe('oldest');
    expect(db.syncData).toEqual(before);
    first.dispose();
    second.dispose();
  });
});
