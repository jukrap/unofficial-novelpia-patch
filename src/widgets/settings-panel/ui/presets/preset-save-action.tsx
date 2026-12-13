import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  findPreset,
  presetRevision,
  presetSettingsEqual,
  type PresetStore,
} from '@/entities/preset';
import type { SettingsStore } from '@/entities/settings';
import { MotionButton } from '@/shared/ui/motion-button';
import { Modal } from '../fields/controls';

/** Save the live reading settings, never the independent editor's draft. */
export function PresetSaveAction({
  store,
  presets,
  onNotify,
}: {
  store: SettingsStore;
  presets: PresetStore;
  onNotify: (message: string) => void;
}) {
  const settings = useStore(store.state, (state) => state.settings);
  const snapshot = useStore(presets.state);
  const selected = snapshot.selectedId
    ? findPreset(snapshot.selectedId, snapshot.presets)
    : undefined;
  const dirty = !!selected && !presetSettingsEqual(settings, selected.settings);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    setError('');
    setName(null);
  }, [selected?.id]);
  // The store retains this revision across menu changes and panel reopening.
  const source = snapshot.selectedBaseline;
  const conflict = !!source && !!selected && presetRevision(source) !== presetRevision(selected);
  const save = async (newName?: string) => {
    if (busyRef.current || !source) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const current = { ...store.getSnapshot().settings };
    try {
      await store.flush();
      if (store.getSnapshot().error) throw new Error(store.getSnapshot().error);
      if (presets.getSnapshot().selectedId !== source.id)
        throw new Error('적용한 프리셋이 바뀌었습니다. 저장할 대상을 다시 확인해 주세요.');
      const saved =
        newName !== undefined
          ? await presets.save(newName, source.description, current, undefined, { select: true })
          : await presets.saveCurrent(source, current);
      setName(null);
      onNotify(`‘${saved.name}’ 프리셋에 저장했습니다.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  if (!dirty || !selected) return null;
  return (
    <div className="preset-save-action" aria-busy={busy}>
      <span className="preset-save-target" title={selected.name}>
        {selected.name}
      </span>
      <MotionButton
        type="button"
        className="primary"
        disabled={busy || conflict}
        onClick={() => {
          if (!selected.isDefault) {
            void save();
            return;
          }
          const used = new Set(snapshot.presets.map((preset) => preset.name));
          const base = `${selected.name.slice(0, 65)} 복사`;
          let unique = base;
          for (let n = 2; used.has(unique); n++) unique = `${base} (${n})`;
          setName(unique);
          setError('');
        }}
      >
        {busy ? '저장 중…' : selected.isDefault ? '새 프리셋으로 저장' : '프리셋에 저장'}
      </MotionButton>
      {error || conflict ? (
        <p className="preset-save-error" role="alert">
          {error || '다른 화면에서 프리셋이 바뀌었습니다. 프리셋 탭에서 최신 내용을 확인해 주세요.'}
        </p>
      ) : null}
      {name !== null ? (
        <Modal
          title="새 프리셋으로 저장"
          onClose={() => {
            if (!busy) setName(null);
          }}
        >
          <label>
            프리셋 이름
            <input
              autoFocus
              value={name}
              maxLength={80}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {error ? (
            <p className="message error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="button-row modal-actions">
            <MotionButton type="button" disabled={busy} onClick={() => setName(null)}>
              취소
            </MotionButton>
            <MotionButton
              type="button"
              className="primary"
              disabled={busy || !name.trim()}
              onClick={() => void save(name.trim())}
            >
              {busy ? '저장 중…' : '저장'}
            </MotionButton>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
