import {
  useEffect, useRef, useState, type CSSProperties,
} from 'react';
import { friendlyError } from './app-utils';
import { t } from './i18n';
import { CustomSelect } from './ui-components';
import type { ModelConfigDraft, ModelOption, SessionModelConfig } from './app-types';
import { reasoningEffortLabel, reasoningSliderOptions, reasoningSliderValue } from './model-reasoning';

function fastTierAvailable(model: ModelOption | undefined) {
  return Boolean(model?.serviceTiers.some((tier) => /(?:fast|priority)/i.test(`${tier.id} ${tier.name}`)));
}

export function ModelConfigControl({
  config, loading, disabled, onSave, hasSession = false, onRefresh, onOpenDesktop, onReset,
}: {
  config: SessionModelConfig | null;
  loading: boolean;
  disabled: boolean;
  onSave: (draft: ModelConfigDraft) => Promise<void>;
  hasSession?: boolean;
  onRefresh?: () => void;
  onOpenDesktop?: () => Promise<unknown>;
  onReset?: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<ModelConfigDraft | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selectedModel = config?.models.find((model) => model.model === config.model);
  const draftModel = config?.models.find((model) => model.model === draft?.model);
  const effortOptions = reasoningSliderOptions(draftModel);
  const effortIndex = Math.max(0, effortOptions
    .findIndex((option) => option.reasoningEffort === draft?.reasoningEffort));
  const effortProgress = effortOptions.length > 1 ? (effortIndex / (effortOptions.length - 1)) * 100 : 100;
  const configKey = JSON.stringify(config);

  useEffect(() => {
    setOpen(false);
    setError('');
    if (!config) {
      setDraft(null);
      return;
    }
    const model = config.models.find((candidate) => candidate.model === config.model);
    setDraft({
      model: config.model,
      reasoningEffort: reasoningSliderValue(model, config.reasoningEffort),
      fastMode: config.fastMode,
    });
  }, [configKey]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const save = async () => {
    if (!draft || saving || disabled) return;
    setSaving(true);
    setError('');
    try {
      await onSave(draft);
      setOpen(false);
    } catch (saveError) {
      setError(friendlyError(saveError));
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    if (!onReset || saving || disabled) return;
    setSaving(true); setError('');
    void onReset().then(() => setOpen(false)).catch(error => setError(friendlyError(error))).finally(() => setSaving(false));
  };

  const pending = loading && !config;
  const effortPending = pending || Boolean(config?.source === 'desktop'
    && config.serviceTier === null && !config.reasoningEffort);
  const unavailable = hasSession && !config && !loading;
  const unknownModel = Boolean(config?.appliesOnSend && !config.model);
  const displayModel = selectedModel?.displayName || config?.model
    || (unknownModel ? t('选择模型', 'Select model') : unavailable ? t('模型读取失败', 'Model unavailable') : t('自动选择', 'Automatic'));
  return (
    <div className={`model-config${open ? ' open' : ''}`} ref={rootRef}>
      <button
        className="model-config-summary"
        type="button"
        disabled={loading || (Boolean(config?.readOnly) && !config?.appliesOnSend && !onRefresh && !config?.unavailableReason) || (!config && !(unavailable && onRefresh))}
        onClick={() => config?.unavailableReason ? setOpen((current) => !current)
          : unavailable || (config?.readOnly && !config?.appliesOnSend) ? onRefresh?.() : setOpen((current) => !current)}
        aria-expanded={open}
        aria-busy={pending}
        aria-label={pending ? t('正在读取模型和思考强度', 'Loading model and reasoning effort') : undefined}
        title={config?.unavailableReason ? friendlyError(new Error(config.unavailableReason))
          : config?.appliesOnSend ? t('模型与思考强度将在发送下一条消息时生效', 'Model and reasoning effort apply when you send the next message')
          : config?.source === 'persisted' ? t('上次保存的模型设置；点击重新读取实时设置', 'Last saved model settings; click to retry reading live settings')
          : config?.readOnly ? t('完整设置暂不可用；点击重新读取', 'Full settings are unavailable; click to retry')
          : unavailable ? t('重新读取当前模型', 'Retry reading the current model')
          : disabled ? t('会话执行中，可预选并在结束后保存', 'Preselect now and save after the task finishes') : t('配置后续轮次', 'Configure subsequent turns')}
      >
        {pending ? <i className="model-config-placeholder" aria-hidden="true" /> : <>
          <span className="model-config-model">{displayModel}</span>
          {!effortPending && <span className="model-config-effort">
            {unavailable ? t('点击重试', 'Retry') : config?.reasoningEffort ? reasoningEffortLabel(config.reasoningEffort)
              : config?.appliesOnSend ? t('思考未知', 'Unknown reasoning') : t('默认思考', 'Default reasoning')}
          </span>}
          {(config?.fastMode || config?.lastSavedFastMode) && (
            <span className={`fast${config.lastSavedFastMode ? '' : ' active'}`}
              aria-label={config.lastSavedFastMode ? t('上次记录为快速模式', 'Last saved speed was Fast') : t('快速模式', 'Fast mode')}
              title={config.lastSavedFastMode ? t('上次记录为快速模式', 'Last saved speed was Fast') : t('快速模式', 'Fast mode')}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11.2 1.8 4.7 10h4.8l-.8 8.2 6.6-9.6h-4.8l.7-6.8Z" /></svg>
            </span>
          )}
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
          </>}
      </button>
      {open && config?.unavailableReason && <div className="model-config-popover">
        <p className="model-config-hint" role="status">{friendlyError(new Error(config.unavailableReason))}</p>
        {config.hasOverride && onReset && <button type="button" disabled={disabled || saving} onClick={reset}>
          {t('跟随电脑端', 'Follow computer')}
        </button>}
        {onOpenDesktop && <footer><button type="button" disabled={saving} onClick={() => {
          if (saving) return;
          setSaving(true); setError('');
          void onOpenDesktop().then(() => setOpen(false)).catch(error => setError(friendlyError(error))).finally(() => setSaving(false));
        }}>
          {t('在电脑端打开此会话', 'Open this task on the computer')}
        </button></footer>}
        {error && <p role="alert">{error}</p>}
      </div>}
      {open && draft && config && !config.unavailableReason && (
        <div className="model-config-popover">
          <div className="model-config-toolbar">
            <button
              className={`model-fast-button${draft.fastMode ? ' active' : ''}`}
              type="button"
              aria-pressed={draft.fastMode}
              aria-label={draft.fastMode ? t('关闭快速模式', 'Turn off fast mode') : t('开启快速模式', 'Turn on fast mode')}
              title={config.fastModeSupported === false ? t('快速模式请在电脑端设置', 'Set fast mode on your computer') : fastTierAvailable(draftModel)
                ? draft.fastMode ? t('关闭快速模式', 'Turn off fast mode') : t('开启快速模式', 'Turn on fast mode')
                : t('当前模型不支持快速模式', 'Fast mode is not available for this model')}
              disabled={saving || config.fastModeSupported === false || !fastTierAvailable(draftModel)}
              onClick={() => setDraft({ ...draft, fastMode: !draft.fastMode })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m13.3 2.5-8 10h5.9l-1 9 8.5-12h-6.1l.7-7Z" /></svg>
            </button>
            <CustomSelect
              className="model-config-model-select"
              value={draft.model}
              disabled={saving || !config.models.length}
              ariaLabel={t('选择模型', 'Select model')}
              triggerContent={(
                <>
                  <strong>{draftModel?.displayName || draft.model || t('选择模型', 'Select model')}</strong>
                  <em>{reasoningEffortLabel(draft.reasoningEffort)}</em>
                </>
              )}
              options={config.models.map((model) => ({
                value: model.model,
                label: model.displayName,
                description: model.description,
              }))}
              onChange={(value) => {
                const nextModel = config.models.find((model) => model.model === value);
                if (!nextModel) return;
                setDraft({
                  model: nextModel.model,
                  reasoningEffort: reasoningSliderValue(nextModel, draft.reasoningEffort),
                  fastMode: config.fastModeSupported !== false && draft.fastMode && fastTierAvailable(nextModel),
                });
              }}
            />
          </div>
          <label className="model-reasoning-slider">
            <span className="visually-hidden">{t('思考强度', 'Reasoning effort')}</span>
            <input
              type="range"
              min="0"
              max={Math.max(0, effortOptions.length - 1)}
              step="1"
              value={effortIndex}
              disabled={saving || effortOptions.length < 2}
              aria-label={t('思考强度', 'Reasoning effort')}
              aria-valuetext={reasoningEffortLabel(draft.reasoningEffort)}
              style={{ '--reasoning-progress': `${effortProgress}%` } as CSSProperties}
              onChange={(event) => {
                const nextEffort = effortOptions[Number(event.target.value)];
                if (nextEffort) setDraft({ ...draft, reasoningEffort: nextEffort.reasoningEffort });
              }}
            />
            <span className="model-reasoning-dots" aria-hidden="true">
              {effortOptions.map((option, index) => (
                <i
                  className={`${index <= effortIndex ? 'active' : ''}${index === effortIndex ? ' current' : ''}`}
                  key={option.reasoningEffort}
                />
              ))}
            </span>
          </label>
          {!config.models.length && <p className="model-config-hint" role="status">{t(
            '模型列表暂不可用，请重试读取。已保存的选择仍会保留。',
            'The model list is unavailable. Retry loading; your saved choice is preserved.',
          )}</p>}
          {config.appliesOnSend && <p className="model-config-hint" role="status">
            {config.hasOverride
              ? t('下一条消息使用网页选择。电脑端更改模型或思考强度后，将自动跟随。', 'Your next message uses the Web selection. Changing the model or effort on your computer restores sync.')
              : t('正在跟随电脑端。保存后，下一条消息使用网页选择。', 'Following your computer. Save to choose settings for your next message.')}
            {' '}{config.lastSavedFastMode
              ? t('上次记录为快速模式，可在电脑端调整。', 'The last saved speed was Fast. Adjust it on your computer.')
              : t('快速模式请在电脑端设置。', 'Set fast mode on your computer.')}
          </p>}
          {disabled && <p className="model-config-hint">{t(
            '当前正在执行，可预选并在结束后保存',
            'Preselect now and save after the task finishes',
          )}</p>}
          {error && <p role="alert">{error}</p>}
          <footer>
            {!config.models.length && onRefresh && <button type="button" disabled={saving} onClick={() => {
              setOpen(false); onRefresh();
            }}>{t('重试读取', 'Retry loading')}</button>}
            {config.appliesOnSend && config.hasOverride && onReset && <button type="button" disabled={disabled || saving} onClick={reset}>{t('跟随电脑端', 'Follow computer')}</button>}
            <button type="button" onClick={() => setOpen(false)}>{t('取消', 'Cancel')}</button>
            <button className="primary-action" type="button" disabled={disabled || saving || config.readOnly || !draftModel || !effortOptions.length} onClick={() => void save()}>
              {saving ? t('保存中…', 'Saving…') : t('保存', 'Save')}
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
