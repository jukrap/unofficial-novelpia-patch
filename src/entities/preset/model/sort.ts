import type { Preset } from '@/shared/model/preferences';

export const presetSortOrders = ['newest', 'oldest', 'name'] as const;
export type PresetSortOrder = (typeof presetSortOrders)[number];
export function parsePresetSortOrder(value: unknown): PresetSortOrder {
  return presetSortOrders.includes(value as PresetSortOrder)
    ? (value as PresetSortOrder)
    : 'newest';
}
export function sortPresets(presets: readonly Preset[], order: PresetSortOrder): Preset[] {
  return presets
    .map((preset, index) => ({ preset, index }))
    .sort((a, b) => {
      if (order === 'name')
        return (
          a.preset.name.localeCompare(b.preset.name, 'ko', { numeric: true }) || a.index - b.index
        );
      const difference = a.preset.createdAt - b.preset.createdAt || a.index - b.index;
      return order === 'oldest' ? difference : -difference;
    })
    .map(({ preset }) => preset);
}
