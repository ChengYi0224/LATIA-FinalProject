"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Banner } from "@/components/banner";
import {
  createAdminPhrase,
  createAdminTemplate,
  deleteAdminPhrase,
  updateAdminPhrase,
  updateAdminTemplate,
  type AdminPhraseDto,
  type AdminTemplateDto,
} from "@/components/client/admin-api";
import {
  groupPhrasesByOutcome,
  validatePhraseDraft,
  validateTemplateDraft,
  type PhraseDraft,
  type PhraseDraftErrors,
  type TemplateDraft,
  type TemplateDraftErrors,
} from "@/components/client/admin-form";
import type { ApiResult, QuestionOutcome } from "@/components/client/api";
import { EmptyState } from "@/components/empty-state";
import { Modal } from "@/components/modal";
import { Stepper } from "@/components/stepper";
import { useToast } from "@/components/toast";

interface AdminTemplatesPanelProps {
  templates: AdminTemplateDto[];
  phrases: AdminPhraseDto[];
  onTemplatesChange: (next: AdminTemplateDto[]) => void;
  onPhrasesChange: (next: AdminPhraseDto[]) => void;
  onAuthFailure: (result: ApiResult<unknown>) => boolean;
}

const GENERIC_SCOPE = "__generic__";

function sortTemplates(list: AdminTemplateDto[]): AdminTemplateDto[] {
  return [...list].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key),
  );
}

function sortPhrases(list: AdminPhraseDto[]): AdminPhraseDto[] {
  return [...list].sort((a, b) => {
    const tA = a.templateId ?? "";
    const tB = b.templateId ?? "";
    if (tA !== tB) {
      if (!tA) return -1;
      if (!tB) return 1;
      return tA.localeCompare(tB);
    }
    if (a.outcome !== b.outcome) {
      return a.outcome.localeCompare(b.outcome);
    }
    return a.text.localeCompare(b.text);
  });
}

function SwitchButton({
  checked,
  label,
  disabled = false,
  onToggle,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 active:scale-[0.95] disabled:opacity-45 ${
        checked ? "bg-[var(--ok-bg)] ring-1 ring-inset ring-[var(--ok)]/45" : "bg-[var(--control-hover)]"
      }`}
    >
      <span
        className={`absolute top-[3px] left-[3px] h-[16px] w-[16px] rounded-full shadow-sm transition-transform duration-200 ease-[var(--ease-spring)] ${
          checked
            ? "translate-x-[16px] bg-[var(--ok)]"
            : "translate-x-0 bg-[var(--muted)]"
        }`}
      />
    </button>
  );
}

const LIGHT_ADD_BUTTON_CLASS =
  "action-link-muted h-8 shrink-0 rounded-[var(--r-sm)] px-2.5 text-[13px] font-medium transition-colors hover:bg-[var(--control)] active:scale-[0.97]";

const HOVER_ACTION_GROUP_CLASS =
  "opacity-100 transition-opacity duration-150 [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:pointer-events-auto [@media(hover:hover)]:group-focus-within:opacity-100";

export function AdminTemplatesPanel({
  templates,
  phrases,
  onTemplatesChange,
  onPhrasesChange,
  onAuthFailure,
}: AdminTemplatesPanelProps) {
  const { showToast } = useToast();
  const [selectedScope, setSelectedScope] = useState<string>(GENERIC_SCOPE);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

  // 模板表單狀態
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<AdminTemplateDto | null>(null);
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft>({
    key: "",
    text: "",
    defaultThresholdPct: 50,
    sortOrder: 0,
    isActive: true,
  });
  const [templateErrors, setTemplateErrors] = useState<TemplateDraftErrors>({});
  const [templateSubmitError, setTemplateSubmitError] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);

  // 台詞表單狀態
  const [phraseModalOpen, setPhraseModalOpen] = useState(false);
  const [editingPhrase, setEditingPhrase] = useState<AdminPhraseDto | null>(null);
  const [phraseDraft, setPhraseDraft] = useState<PhraseDraft>({
    templateId: null,
    outcome: "passed",
    text: "",
    isActive: true,
  });
  const [phraseErrors, setPhraseErrors] = useState<PhraseDraftErrors>({});
  const [phraseSubmitError, setPhraseSubmitError] = useState<string | null>(null);
  const [savingPhrase, setSavingPhrase] = useState(false);

  // 刪除台詞確認
  const [deletePhraseTarget, setDeletePhraseTarget] = useState<AdminPhraseDto | null>(null);
  const [deletingPhrase, setDeletingPhrase] = useState(false);

  const activeScope = useMemo(() => {
    if (selectedScope === GENERIC_SCOPE) {
      return GENERIC_SCOPE;
    }
    return templates.some((t) => t.id === selectedScope)
      ? selectedScope
      : GENERIC_SCOPE;
  }, [selectedScope, templates]);

  const activeScopeTitle = useMemo(() => {
    if (activeScope === GENERIC_SCOPE) {
      return "通用";
    }
    return templates.find((t) => t.id === activeScope)?.text ?? "通用";
  }, [activeScope, templates]);

  const scopedPhrases = useMemo(() => {
    const targetId = activeScope === GENERIC_SCOPE ? null : activeScope;
    return phrases.filter((phrase) => phrase.templateId === targetId);
  }, [activeScope, phrases]);

  const groupedPhrases = useMemo(
    () => groupPhrasesByOutcome(scopedPhrases),
    [scopedPhrases],
  );

  const setBusy = (id: string, busy: boolean) => {
    setBusyIds((prev) => {
      if (busy) {
        return { ...prev, [id]: true };
      }
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // --- 模板操作 ---
  const openCreateTemplate = () => {
    const nextOrder =
      templates.length > 0
        ? Math.max(...templates.map((item) => item.sortOrder)) + 1
        : 1;
    setEditingTemplate(null);
    setTemplateDraft({
      key: "",
      text: "",
      defaultThresholdPct: 50,
      sortOrder: nextOrder,
      isActive: true,
    });
    setTemplateErrors({});
    setTemplateSubmitError(null);
    setTemplateModalOpen(true);
  };

  const openEditTemplate = (template: AdminTemplateDto) => {
    setEditingTemplate(template);
    setTemplateDraft({
      key: template.key,
      text: template.text,
      defaultThresholdPct: template.defaultThresholdPct,
      sortOrder: template.sortOrder,
      isActive: template.isActive,
    });
    setTemplateErrors({});
    setTemplateSubmitError(null);
    setTemplateModalOpen(true);
  };

  const handleSaveTemplate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validateTemplateDraft(templateDraft);
    if (errors) {
      setTemplateErrors(errors);
      return;
    }

    const payload = {
      key: templateDraft.key.trim(),
      text: templateDraft.text.trim(),
      defaultThresholdPct: templateDraft.defaultThresholdPct,
      sortOrder: templateDraft.sortOrder,
      isActive: templateDraft.isActive,
    };

    setSavingTemplate(true);
    setTemplateSubmitError(null);

    const result = editingTemplate
      ? await updateAdminTemplate(editingTemplate.id, payload)
      : await createAdminTemplate(payload);

    setSavingTemplate(false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      setTemplateSubmitError(result.message);
      return;
    }

    const saved = result.data.template;
    const nextList = editingTemplate
      ? templates.map((item) => (item.id === saved.id ? saved : item))
      : [...templates, saved];
    onTemplatesChange(sortTemplates(nextList));
    setTemplateModalOpen(false);
    showToast("已儲存");
  };

  const handleToggleTemplateActive = async (template: AdminTemplateDto) => {
    const busyKey = `tpl:${template.id}`;
    if (busyIds[busyKey]) {
      return;
    }
    setBusy(busyKey, true);
    const result = await updateAdminTemplate(template.id, {
      isActive: !template.isActive,
    });
    setBusy(busyKey, false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      showToast(result.message);
      return;
    }

    const saved = result.data.template;
    onTemplatesChange(
      sortTemplates(
        templates.map((item) => (item.id === saved.id ? saved : item)),
      ),
    );
    showToast(saved.isActive ? "已啟用" : "已停用");
  };

  // --- 台詞操作 ---
  const openCreatePhrase = (outcome: QuestionOutcome) => {
    setEditingPhrase(null);
    setPhraseDraft({
      templateId: activeScope === GENERIC_SCOPE ? null : activeScope,
      outcome,
      text: "",
      isActive: true,
    });
    setPhraseErrors({});
    setPhraseSubmitError(null);
    setPhraseModalOpen(true);
  };

  const openEditPhrase = (phrase: AdminPhraseDto) => {
    setEditingPhrase(phrase);
    setPhraseDraft({
      templateId: phrase.templateId,
      outcome: phrase.outcome,
      text: phrase.text,
      isActive: phrase.isActive,
    });
    setPhraseErrors({});
    setPhraseSubmitError(null);
    setPhraseModalOpen(true);
  };

  const handleSavePhrase = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validatePhraseDraft(phraseDraft);
    if (errors) {
      setPhraseErrors(errors);
      return;
    }

    const payload = {
      templateId: phraseDraft.templateId,
      outcome: phraseDraft.outcome,
      text: phraseDraft.text.trim(),
      isActive: phraseDraft.isActive,
    };

    setSavingPhrase(true);
    setPhraseSubmitError(null);

    const result = editingPhrase
      ? await updateAdminPhrase(editingPhrase.id, payload)
      : await createAdminPhrase(payload);

    setSavingPhrase(false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      setPhraseSubmitError(result.message);
      return;
    }

    const saved = result.data.phrase;
    const nextList = editingPhrase
      ? phrases.map((item) => (item.id === saved.id ? saved : item))
      : [...phrases, saved];
    onPhrasesChange(sortPhrases(nextList));
    setSelectedScope(saved.templateId ?? GENERIC_SCOPE);
    setPhraseModalOpen(false);
    showToast("已儲存");
  };

  const handleTogglePhraseActive = async (phrase: AdminPhraseDto) => {
    const busyKey = `phr:${phrase.id}`;
    if (busyIds[busyKey]) {
      return;
    }
    setBusy(busyKey, true);
    const result = await updateAdminPhrase(phrase.id, {
      isActive: !phrase.isActive,
    });
    setBusy(busyKey, false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      showToast(result.message);
      return;
    }

    const saved = result.data.phrase;
    onPhrasesChange(
      sortPhrases(phrases.map((item) => (item.id === saved.id ? saved : item))),
    );
    showToast(saved.isActive ? "已啟用" : "已停用");
  };

  const handleConfirmDeletePhrase = async () => {
    if (!deletePhraseTarget) {
      return;
    }
    setDeletingPhrase(true);
    const result = await deleteAdminPhrase(deletePhraseTarget.id);
    setDeletingPhrase(false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      showToast(result.message);
      return;
    }

    const deletedId = deletePhraseTarget.id;
    onPhrasesChange(phrases.filter((item) => item.id !== deletedId));
    setDeletePhraseTarget(null);
    showToast("已刪除");
  };

  const renderPhraseColumn = (
    outcome: QuestionOutcome,
    title: string,
    items: AdminPhraseDto[],
  ) => (
    <div className="flex min-w-0 flex-col p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="truncate text-[14px] font-medium text-[var(--muted)]">
          {title}
        </h3>
        <button
          type="button"
          onClick={() => openCreatePhrase(outcome)}
          className={LIGHT_ADD_BUTTON_CLASS}
        >
          新增
        </button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="沒有台詞"
          className="flex-1 border-0 bg-transparent py-10"
        />
      ) : (
        <ul className="divide-y divide-[var(--line)]">
          {items.map((phrase) => (
            <li
              key={phrase.id}
              className="group flex flex-col gap-1 py-3 first:pt-1.5 last:pb-1"
            >
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openEditPhrase(phrase)}
                  className={`min-w-0 flex-1 text-left text-[15px] leading-[1.45] wrap-anywhere transition-colors ${
                    phrase.isActive
                      ? "text-[var(--text)]"
                      : "action-link-faint line-through"
                  }`}
                >
                  {phrase.text}
                </button>
                <div className="pt-0.5">
                  <SwitchButton
                    checked={phrase.isActive}
                    label={`${phrase.isActive ? "停用" : "啟用"}台詞 ${phrase.text}`}
                    disabled={Boolean(busyIds[`phr:${phrase.id}`])}
                    onToggle={() => void handleTogglePhraseActive(phrase)}
                  />
                </div>
              </div>
              <div
                className={`flex items-center gap-3 ${HOVER_ACTION_GROUP_CLASS}`}
              >
                <button
                  type="button"
                  onClick={() => openEditPhrase(phrase)}
                  className="action-link-muted text-[12px] transition-colors"
                >
                  編輯
                </button>
                <button
                  type="button"
                  onClick={() => setDeletePhraseTarget(phrase)}
                  className="action-link-bad text-[12px] transition-opacity"
                >
                  刪除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div
      className="glow-frame glow-frame--subtle stagger-item flex flex-1 flex-col overflow-hidden rounded-[var(--r-card)] bg-[var(--surface)] md:grid md:grid-cols-[264px_minmax(0,1fr)] md:divide-x md:divide-[var(--line)]"
      style={{ "--i": 1 } as React.CSSProperties}
    >
      {/* 左欄：題目範圍 */}
      <section className="flex flex-col border-b border-[var(--line)] md:border-b-0">
        <div className="flex h-[56px] shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-4">
          <h2 className="text-[16px] font-semibold text-[var(--text)]">
            題目模板
          </h2>
          <button
            type="button"
            onClick={openCreateTemplate}
            className={LIGHT_ADD_BUTTON_CLASS}
          >
            新增
          </button>
        </div>

        <ul className="flex flex-col gap-0.5 p-2">
          <li>
            <button
              type="button"
              aria-current={activeScope === GENERIC_SCOPE ? "true" : undefined}
              onClick={() => setSelectedScope(GENERIC_SCOPE)}
              className={`flex w-full items-center rounded-[var(--r-control)] px-3 py-2.5 text-left text-[15px] transition-colors ${
                activeScope === GENERIC_SCOPE
                  ? "bg-[var(--control)] font-medium text-[var(--text)]"
                  : "action-link-muted hover:bg-[var(--control)]/45"
              }`}
            >
              通用
            </button>
          </li>

          {templates.map((template) => {
            const isSelected = activeScope === template.id;
            return (
              <li
                key={template.id}
                className={`group rounded-[var(--r-control)] px-3 py-2.5 transition-colors ${
                  isSelected
                    ? "bg-[var(--control)]"
                    : "hover:bg-[var(--control)]/45"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => setSelectedScope(template.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div
                      className={`text-[15px] leading-[1.35] wrap-anywhere ${
                        template.isActive
                          ? isSelected
                            ? "font-medium text-[var(--text)]"
                            : "text-[var(--text)]"
                          : "text-[var(--faint)]"
                      }`}
                    >
                      {template.text}
                    </div>
                  </button>
                  <div className="pt-0.5">
                    <SwitchButton
                      checked={template.isActive}
                      label={`${template.isActive ? "停用" : "啟用"}模板 ${template.text}`}
                      disabled={Boolean(busyIds[`tpl:${template.id}`])}
                      onToggle={() => void handleToggleTemplateActive(template)}
                    />
                  </div>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-[var(--faint)]">
                    門檻 {template.defaultThresholdPct}%
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditTemplate(template)}
                    className={`action-link-muted transition-colors ${HOVER_ACTION_GROUP_CLASS}`}
                  >
                    編輯
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        {templates.length === 0 ? (
          <EmptyState
            title="沒有題目"
            className="mx-2 mb-2 flex-1 border-0 bg-transparent"
          />
        ) : null}
      </section>

      {/* 右欄：目前選取範圍的台詞 */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-[56px] shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-4">
          <h2 className="truncate text-[16px] font-semibold text-[var(--text)]">
            {activeScopeTitle}
          </h2>
        </div>

        <div className="grid flex-1 grid-cols-1 divide-y divide-[var(--line)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {renderPhraseColumn("passed", "成立", groupedPhrases.passed)}
          {renderPhraseColumn("failed", "不成立", groupedPhrases.failed)}
        </div>
      </section>

      {/* 模板新增 / 編輯 Modal */}
      <Modal
        open={templateModalOpen}
        title={editingTemplate ? "編輯題目模板" : "新題目模板"}
        onClose={() => {
          if (!savingTemplate) {
            setTemplateModalOpen(false);
          }
        }}
      >
        <form
          onSubmit={handleSaveTemplate}
          noValidate
          className="flex flex-col gap-4"
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] text-[var(--muted)]">代號</span>
            <input
              type="text"
              value={templateDraft.key}
              placeholder="end_early"
              onChange={(event) => {
                setTemplateDraft((prev) => ({
                  ...prev,
                  key: event.target.value,
                }));
                setTemplateErrors((prev) => ({ ...prev, key: undefined }));
              }}
              className="input-field font-mono text-[14px]"
              disabled={savingTemplate}
            />
            {templateErrors.key ? (
              <span className="text-[12px] text-[var(--bad)]">
                {templateErrors.key}
              </span>
            ) : null}
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] text-[var(--muted)]">題目</span>
            <input
              type="text"
              value={templateDraft.text}
              placeholder="該散了嗎"
              maxLength={40}
              onChange={(event) => {
                setTemplateDraft((prev) => ({
                  ...prev,
                  text: event.target.value,
                }));
                setTemplateErrors((prev) => ({ ...prev, text: undefined }));
              }}
              className="input-field text-[15px]"
              disabled={savingTemplate}
            />
            {templateErrors.text ? (
              <span className="text-[12px] text-[var(--bad)]">
                {templateErrors.text}
              </span>
            ) : null}
          </label>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] text-[var(--text)]">預設門檻</span>
            <Stepper
              value={templateDraft.defaultThresholdPct}
              min={1}
              max={100}
              editable
              suffix="%"
              ariaLabel="預設門檻"
              onChange={(value) => {
                setTemplateDraft((prev) => ({
                  ...prev,
                  defaultThresholdPct: value,
                }));
                setTemplateErrors((prev) => ({
                  ...prev,
                  defaultThresholdPct: undefined,
                }));
              }}
            />
          </div>
          {templateErrors.defaultThresholdPct ? (
            <span className="-mt-2 text-right text-[12px] text-[var(--bad)]">
              {templateErrors.defaultThresholdPct}
            </span>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] text-[var(--text)]">排序</span>
            <Stepper
              value={templateDraft.sortOrder}
              min={-999}
              max={999}
              editable
              ariaLabel="排序"
              onChange={(value) => {
                setTemplateDraft((prev) => ({
                  ...prev,
                  sortOrder: value,
                }));
                setTemplateErrors((prev) => ({
                  ...prev,
                  sortOrder: undefined,
                }));
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] text-[var(--text)]">啟用</span>
            <SwitchButton
              checked={templateDraft.isActive}
              label="啟用模板"
              onToggle={() =>
                setTemplateDraft((prev) => ({
                  ...prev,
                  isActive: !prev.isActive,
                }))
              }
            />
          </div>

          {templateSubmitError ? (
            <Banner tone="error">{templateSubmitError}</Banner>
          ) : null}

          <div className="mt-2 flex gap-2.5">
            <button
              type="button"
              disabled={savingTemplate}
              onClick={() => setTemplateModalOpen(false)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingTemplate}
              className="btn-base btn-primary flex-1"
            >
              {savingTemplate ? "儲存中" : "儲存"}
            </button>
          </div>
        </form>
      </Modal>

      {/* 台詞新增 / 編輯 Modal */}
      <Modal
        open={phraseModalOpen}
        title={editingPhrase ? "編輯台詞" : "新台詞"}
        onClose={() => {
          if (!savingPhrase) {
            setPhraseModalOpen(false);
          }
        }}
      >
        <form
          onSubmit={handleSavePhrase}
          noValidate
          className="flex flex-col gap-4"
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] text-[var(--muted)]">適用題目</span>
            <select
              value={phraseDraft.templateId ?? GENERIC_SCOPE}
              onChange={(event) => {
                const value = event.target.value;
                setPhraseDraft((prev) => ({
                  ...prev,
                  templateId: value === GENERIC_SCOPE ? null : value,
                }));
              }}
              className="input-field bg-[var(--control)] text-[14px]"
              disabled={savingPhrase}
            >
              <option value={GENERIC_SCOPE}>通用</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.text}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-[var(--muted)]">結果</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  setPhraseDraft((prev) => ({ ...prev, outcome: "passed" }))
                }
                className={`btn-base btn-sm border ${
                  phraseDraft.outcome === "passed"
                    ? "choice-ok-active"
                    : "action-link-muted border-transparent"
                }`}
              >
                成立
              </button>
              <button
                type="button"
                onClick={() =>
                  setPhraseDraft((prev) => ({ ...prev, outcome: "failed" }))
                }
                className={`btn-base btn-sm border ${
                  phraseDraft.outcome === "failed"
                    ? "choice-bad-active"
                    : "action-link-muted border-transparent"
                }`}
              >
                不成立
              </button>
            </div>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] text-[var(--muted)]">內容</span>
            <textarea
              rows={2}
              maxLength={60}
              value={phraseDraft.text}
              placeholder="可以散了"
              onChange={(event) => {
                setPhraseDraft((prev) => ({
                  ...prev,
                  text: event.target.value,
                }));
                setPhraseErrors((prev) => ({ ...prev, text: undefined }));
              }}
              className="w-full resize-none rounded-[var(--r-control)] border border-[var(--line)] bg-[var(--surface-raised)] px-3.5 py-2.5 text-[15px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
              disabled={savingPhrase}
            />
            {phraseErrors.text ? (
              <span className="text-[12px] text-[var(--bad)]">
                {phraseErrors.text}
              </span>
            ) : null}
          </label>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] text-[var(--text)]">啟用</span>
            <SwitchButton
              checked={phraseDraft.isActive}
              label="啟用台詞"
              onToggle={() =>
                setPhraseDraft((prev) => ({
                  ...prev,
                  isActive: !prev.isActive,
                }))
              }
            />
          </div>

          {phraseSubmitError ? (
            <Banner tone="error">{phraseSubmitError}</Banner>
          ) : null}

          <div className="mt-2 flex gap-2.5">
            <button
              type="button"
              disabled={savingPhrase}
              onClick={() => setPhraseModalOpen(false)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingPhrase}
              className="btn-base btn-primary flex-1"
            >
              {savingPhrase ? "儲存中" : "儲存"}
            </button>
          </div>
        </form>
      </Modal>

      {/* 刪除台詞確認 Modal */}
      <Modal
        open={Boolean(deletePhraseTarget)}
        title="刪除台詞確認"
        onClose={() => {
          if (!deletingPhrase) {
            setDeletePhraseTarget(null);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={deletingPhrase}
              onClick={() => setDeletePhraseTarget(null)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deletingPhrase}
              onClick={() => void handleConfirmDeletePhrase()}
              className="btn-base btn-danger flex-1"
            >
              {deletingPhrase ? "刪除中" : "確定刪除"}
            </button>
          </>
        }
      >
        <p className="wrap-anywhere text-[var(--text)]">
          {deletePhraseTarget?.text}
        </p>
      </Modal>
    </div>
  );
}
