import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { FileCode2, Film, Loader2, Sparkles, X } from 'lucide-react';
import { db, generateSafeId, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  compressSpriteSheetFile,
  parseLottieJsonFile,
} from '../../lib/animatedEmojis';
import { AnimatedEmojiRenderer } from '../common/AnimatedEmojiRenderer';

interface AnimatedEmojiModalProps {
  open: boolean;
  ownerId: string;
  onClose: () => void;
  onCreated?: () => void;
}

export function AnimatedEmojiModal({
  open,
  ownerId,
  onClose,
  onCreated,
}: AnimatedEmojiModalProps) {
  const [name, setName] = useState('');
  const [format, setFormat] = useState<'lottie' | 'sprite'>('lottie');
  const [payload, setPayload] = useState('');
  const [cols, setCols] = useState(4);
  const [rows, setRows] = useState(1);
  const [fps, setFps] = useState(12);
  const [isPublic, setIsPublic] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleLottiePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setLoadingFile(true);
    try {
      const compact = await parseLottieJsonFile(file);
      setFormat('lottie');
      setPayload(compact);
      if (!name.trim()) {
        setName(file.name.replace(/\.json$/i, '').slice(0, 40));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur fichier Lottie.');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleSpritePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setLoadingFile(true);
    try {
      const compressed = await compressSpriteSheetFile(file);
      setFormat('sprite');
      setPayload(compressed);
      if (!name.trim()) {
        setName(file.name.replace(/\.[^.]+$/, '').slice(0, 40));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur sprite sheet.');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payload) {
      setError('Importez un fichier Lottie (.json) ou une image sprite sheet.');
      return;
    }
    setError(null);
    setSaving(true);
    const id = generateSafeId('ae');
    try {
      const docPayload: Record<string, unknown> = {
        id,
        ownerId,
        name: (name.trim() || 'Émoji animé').slice(0, 60),
        format,
        payload,
        isPublic,
        createdAt: serverTimestamp(),
      };
      if (format === 'sprite') {
        docPayload.cols = Math.max(1, Math.min(32, cols));
        docPayload.rows = Math.max(1, Math.min(32, rows));
        docPayload.fps = Math.max(1, Math.min(60, fps));
      }
      await setDoc(doc(db, 'animatedEmojis', id), docPayload);
      setName('');
      setPayload('');
      onCreated?.();
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `animatedEmojis/${id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
            <h3 className="font-display text-base font-bold">
              Créer un émoji animé
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <label className="min-h-[44px] px-3 rounded-xl border border-dashed border-black/20 dark:border-white/20 hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center gap-2 text-xs font-medium cursor-pointer">
              <FileCode2 className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Fichier Lottie (.json)</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleLottiePick}
                className="hidden"
              />
            </label>
            <label className="min-h-[44px] px-3 rounded-xl border border-dashed border-black/20 dark:border-white/20 hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center gap-2 text-xs font-medium cursor-pointer">
              <Film className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
              <span>Sprite Sheet (image)</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleSpritePick}
                className="hidden"
              />
            </label>
          </div>

          <input
            type="text"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nom de l'émoji animé (ex : Danse Prunelle)"
            className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-sm"
          />

          {format === 'sprite' && payload && (
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs space-y-1">
                <span className="text-[#6E6474] dark:text-[#9A91A1]">Colonnes</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={cols}
                  onChange={(e) => setCols(Number(e.target.value) || 1)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="text-[#6E6474] dark:text-[#9A91A1]">Lignes</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={rows}
                  onChange={(e) => setRows(Number(e.target.value) || 1)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="text-[#6E6474] dark:text-[#9A91A1]">Images/s</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value) || 12)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                />
              </label>
            </div>
          )}

          {/* Live animated preview */}
          <div className="min-h-[116px] rounded-2xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex flex-col items-center justify-center p-4 gap-2">
            {loadingFile ? (
              <Loader2 className="w-6 h-6 animate-spin text-[#6B2D5C]" />
            ) : payload ? (
              <>
                <AnimatedEmojiRenderer
                  format={format}
                  payload={payload}
                  cols={cols}
                  rows={rows}
                  fps={fps}
                  size="lg"
                  label={name || 'Aperçu'}
                />
                <span className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                  Aperçu en direct ({format === 'lottie' ? 'Lottie JSON' : `Sprite ${cols}×${rows}`})
                </span>
              </>
            ) : (
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] text-center">
                Importez un fichier Lottie (.json) ou une planche de sprites pour prévisualiser l’animation.
              </p>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="accent-[#6B2D5C]"
            />
            <span>Partager en réaction visible par mes contacts</span>
          </label>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving || !payload}
              className="min-h-[40px] px-5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium disabled:opacity-50"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
