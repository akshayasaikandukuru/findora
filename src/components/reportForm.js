/**
 * @fileoverview Accessible report submission modal controller.
 * Handles client-side validation, HTML5 Canvas image compression (< 2 MB),
 * preview rendering, and honest loading/error states.
 */

import { analyzeReportIntake, buildLocalClientFallback } from '../services/apiClient.js';
import { formatByteSize, validateAndCompressImage } from '../services/imageCompression.js';
import { ITEM_CATEGORIES, validateReportInput } from '../services/validation.js';
import { clearElement, createEl } from './domHelpers.js';

/**
 * Maps an intake analysis response into public `aiAttributes` metadata.
 * @param {object} analysis
 * @returns {object}
 */
function toPublicAiAttributes(analysis) {
  const attrs = analysis?.extractedAttributes || {};
  return {
    ...attrs,
    analysisSource: analysis?.aiSource === 'gemini' ? 'gemini' : 'fallback',
  };
}

/**
 * Formats a Date as `YYYY-MM-DDTHH:mm` in local time for `<input type="datetime-local">`.
 * @param {Date} date
 * @returns {string}
 */
function toLocalDateTimeInputValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

/**
 * Initializes the report creation modal dialog and returns control methods.
 * @param {{
 *   dialog: HTMLDialogElement,
 *   form: HTMLFormElement,
 *   onSubmitReport: (rawInput: object, compressedPhoto: { blob: Blob, mimeType: string }|null) => Promise<void>,
 *   analyzeIntake?: Function
 * }} options
 * @returns {{ open: (defaultType: 'LOST'|'FOUND') => void, close: () => void }}
 */
export function initReportFormModal({
  dialog,
  form,
  onSubmitReport,
  analyzeIntake = analyzeReportIntake,
}) {
  const categorySelect = form.querySelector('#report-category');
  const photoInput = form.querySelector('#report-photo');
  const photoFeedback = form.querySelector('#photo-feedback');
  const photoPreviewWrap = form.querySelector('#photo-preview-wrap');
  const removePhotoBtn = form.querySelector('#remove-photo-btn');
  const formAlert = form.querySelector('#form-error-alert');
  const submitBtn = form.querySelector('#submit-report-btn');
  const cancelBtn = form.querySelector('#cancel-report-btn');
  const closeBtn = document.querySelector('#close-report-dialog-btn');
  const aiAnalyzeBtn = form.querySelector('#ai-analyze-btn');
  const aiIntakeStatus = form.querySelector('#ai-intake-status');
  const aiIntakeResults = form.querySelector('#ai-intake-results');

  // Populate categories cleanly via textContent
  clearElement(categorySelect);
  categorySelect.appendChild(
    createEl('option', { text: 'Select a category...', attrs: { value: '' } })
  );
  for (const cat of ITEM_CATEGORIES) {
    categorySelect.appendChild(createEl('option', { text: cat, attrs: { value: cat } }));
  }

  let compressedPhoto = null;
  let previewObjectUrl = null;
  let isSubmitting = false;
  let latestAiAttributes = null;

  function clearAiResults() {
    latestAiAttributes = null;
    if (aiIntakeStatus) {
      aiIntakeStatus.textContent = '';
      aiIntakeStatus.classList.remove('inline-error');
    }
    if (aiIntakeResults) {
      clearElement(aiIntakeResults);
      aiIntakeResults.hidden = true;
    }
  }

  function clearPreview() {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
    compressedPhoto = null;
    clearElement(photoPreviewWrap);
    photoPreviewWrap.hidden = true;
    removePhotoBtn.hidden = true;
    photoFeedback.textContent = 'Accepted: JPEG, PNG, WebP. Automatically resized and compressed below 2 MB. Stored locally on this device.';
    photoFeedback.classList.remove('inline-error');
    if (photoInput) {
      photoInput.value = '';
    }
  }

  function clearFieldErrors() {
    formAlert.hidden = true;
    formAlert.textContent = '';
    const errorNodes = form.querySelectorAll('[data-error-for]');
    for (const node of errorNodes) {
      node.textContent = '';
    }
    const invalidInputs = form.querySelectorAll('[aria-invalid="true"]');
    for (const input of invalidInputs) {
      input.removeAttribute('aria-invalid');
    }
  }

  function applyFieldErrors(errors) {
    for (const [field, message] of Object.entries(errors)) {
      const errorNode = form.querySelector(`[data-error-for="${field}"]`);
      if (errorNode) {
        errorNode.textContent = message;
      }
      const control = form.elements.namedItem(field);
      if (control && typeof control.setAttribute === 'function') {
        control.setAttribute('aria-invalid', 'true');
      }
    }
  }

  photoInput.addEventListener('change', async () => {
    const file = photoInput.files?.[0];
    if (!file) {
      clearPreview();
      return;
    }

    photoFeedback.classList.remove('inline-error');
    photoFeedback.textContent = 'Validating and compressing image...';
    submitBtn.disabled = true;

    try {
      const result = await validateAndCompressImage(file);
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
      previewObjectUrl = URL.createObjectURL(result.blob);
      compressedPhoto = { blob: result.blob, mimeType: result.mimeType };

      clearElement(photoPreviewWrap);
      photoPreviewWrap.appendChild(
        createEl('img', {
          className: 'photo-preview__img',
          attrs: {
            src: previewObjectUrl,
            alt: 'Compressed report photo preview',
          },
        })
      );
      photoPreviewWrap.hidden = false;
      removePhotoBtn.hidden = false;
      photoFeedback.textContent = `Ready (${result.mimeType}): compressed from ${formatByteSize(
        result.originalBytes
      )} to ${formatByteSize(result.compressedBytes)}. Stored on this device only.`;
    } catch (err) {
      clearPreview();
      photoFeedback.textContent = err?.message || 'Invalid image selected.';
      photoFeedback.classList.add('inline-error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  removePhotoBtn.addEventListener('click', () => {
    clearPreview();
  });

  if (aiAnalyzeBtn) {
    aiAnalyzeBtn.addEventListener('click', async () => {
      const formData = new FormData(form);
      const draft = {
        reportType: formData.get('reportType'),
        title: String(formData.get('title') || ''),
        category: String(formData.get('category') || ''),
        color: String(formData.get('color') || ''),
        brand: String(formData.get('brand') || ''),
        location: String(formData.get('location') || ''),
        publicDescription: String(formData.get('publicDescription') || ''),
      };

      if (!draft.title.trim() && !draft.publicDescription.trim() && !compressedPhoto?.blob) {
        aiIntakeStatus.textContent =
          'Enter an item name, brief description, or select a photo before analyzing.';
        aiIntakeStatus.classList.add('inline-error');
        return;
      }

      aiIntakeStatus.classList.remove('inline-error');
      aiIntakeStatus.textContent = 'Analyzing item details...';
      aiAnalyzeBtn.disabled = true;

      try {
        const analysis = await analyzeIntake(draft, compressedPhoto);
        const attrs = analysis.extractedAttributes || {};
        latestAiAttributes = toPublicAiAttributes(analysis);

        clearElement(aiIntakeResults);

        const sourceBadge = createEl('span', {
          className:
            analysis.aiSource === 'gemini' ? 'badge badge--found' : 'badge badge--neutral',
          text:
            analysis.aiSource === 'gemini'
              ? `Gemini AI (${analysis.modelUsed || 'Flash'})`
              : 'Non-AI Fallback',
        });

        aiIntakeResults.appendChild(
          createEl('div', {
            className: 'ai-assistant-row',
            children: [
              sourceBadge,
              createEl('button', {
                className: 'btn btn--secondary btn--sm',
                text: 'Apply Suggested Category & Empty Fields',
                attrs: { type: 'button' },
                onClick: () => {
                  if (analysis.suggestedCategory) {
                    categorySelect.value = analysis.suggestedCategory;
                  }
                  const colorInput = form.querySelector('#report-color');
                  if (colorInput && !colorInput.value.trim() && attrs.primaryColor) {
                    colorInput.value = attrs.primaryColor;
                  }
                  const brandInput = form.querySelector('#report-brand');
                  if (brandInput && !brandInput.value.trim() && attrs.brand) {
                    brandInput.value = attrs.brand;
                  }
                  aiIntakeStatus.textContent = 'Applied suggested category and attributes.';
                },
              }),
            ],
          })
        );

        aiIntakeResults.appendChild(
          createEl('p', {
            className: 'helper-text',
            text: `Suggested Category: ${analysis.suggestedCategory}`,
          })
        );

        if (analysis.suggestedDescription) {
          const descRow = createEl('div', {
            className: 'ai-assistant-row',
            children: [
              createEl('p', {
                className: 'helper-text',
                text: `Suggested Description: "${analysis.suggestedDescription}"`,
              }),
              createEl('button', {
                className: 'btn btn--secondary btn--sm',
                text: 'Use Description',
                attrs: { type: 'button' },
                onClick: () => {
                  const descInput = form.querySelector('#report-public-description');
                  if (descInput) {
                    descInput.value = analysis.suggestedDescription;
                    descInput.focus();
                  }
                },
              }),
            ],
          });
          aiIntakeResults.appendChild(descRow);
        }

        const chips = createEl('div', { className: 'attribute-chips' });
        const chipValues = [
          attrs.itemType ? `Type: ${attrs.itemType}` : null,
          attrs.primaryColor ? `Primary: ${attrs.primaryColor}` : null,
          attrs.secondaryColor ? `Secondary: ${attrs.secondaryColor}` : null,
          attrs.brand ? `Brand: ${attrs.brand}` : null,
          ...(Array.isArray(attrs.distinctiveFeatures)
            ? attrs.distinctiveFeatures.map((f) => `Cue: ${f}`)
            : []),
        ].filter(Boolean);

        for (const label of chipValues) {
          chips.appendChild(createEl('span', { className: 'badge badge--neutral', text: label }));
        }
        if (chipValues.length > 0) {
          aiIntakeResults.appendChild(chips);
        }

        if (analysis.uncertaintyNote) {
          aiIntakeResults.appendChild(
            createEl('p', { className: 'helper-text', text: analysis.uncertaintyNote })
          );
        }

        aiIntakeResults.hidden = false;
        aiIntakeStatus.textContent =
          analysis.aiSource === 'gemini'
            ? 'Gemini AI analysis ready. Review and apply suggestions below.'
            : 'Non-AI fallback suggestions ready. Review before submitting.';
      } catch (err) {
        aiIntakeStatus.textContent = err?.message || 'Unable to analyze item details.';
        aiIntakeStatus.classList.add('inline-error');
      } finally {
        aiAnalyzeBtn.disabled = false;
      }
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    clearFieldErrors();
    const formData = new FormData(form);
    const rawInput = {
      reportType: formData.get('reportType'),
      title: formData.get('title'),
      category: formData.get('category'),
      color: formData.get('color'),
      brand: formData.get('brand'),
      publicDescription: formData.get('publicDescription'),
      location: formData.get('location'),
      occurredAt: formData.get('occurredAt'),
      hiddenDetails: formData.get('hiddenDetails'),
      privateClues: formData.get('privateClues'),
      contactInfo: formData.get('contactInfo'),
      hasPhoto: Boolean(compressedPhoto?.blob),
      aiAttributes: latestAiAttributes,
    };

    const check = validateReportInput(rawInput);
    if (!check.valid) {
      applyFieldErrors(check.errors);
      formAlert.textContent = 'Please fix the highlighted fields before submitting.';
      formAlert.hidden = false;
      const firstInvalid = form.querySelector('[aria-invalid="true"]');
      if (firstInvalid && typeof firstInvalid.focus === 'function') {
        firstInvalid.focus();
      }
      return;
    }

    isSubmitting = true;
    submitBtn.disabled = true;
    if (aiAnalyzeBtn) aiAnalyzeBtn.disabled = true;

    try {
      if (latestAiAttributes === null) {
        submitBtn.textContent = 'Analyzing Item...';
        const publicDraft = {
          reportType: rawInput.reportType,
          title: rawInput.title,
          category: rawInput.category,
          color: rawInput.color,
          brand: rawInput.brand,
          location: rawInput.location,
          publicDescription: rawInput.publicDescription,
        };
        try {
          const analysis = await analyzeIntake(publicDraft, compressedPhoto);
          latestAiAttributes = toPublicAiAttributes(analysis);
        } catch {
          latestAiAttributes = toPublicAiAttributes(
            buildLocalClientFallback({
              ...publicDraft,
              hasPhoto: Boolean(compressedPhoto?.blob),
            })
          );
        }
        rawInput.aiAttributes = latestAiAttributes;
      }

      submitBtn.textContent = 'Saving Report...';
      await onSubmitReport(rawInput, compressedPhoto);
      close();
    } catch (err) {
      if (err?.fieldErrors) {
        applyFieldErrors(err.fieldErrors);
      }
      formAlert.textContent = err?.message || 'Failed to save report. Please try again.';
      formAlert.hidden = false;
    } finally {
      isSubmitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Report';
      if (aiAnalyzeBtn) aiAnalyzeBtn.disabled = false;
    }
  });

  function open(defaultType = 'LOST') {
    form.reset();
    clearFieldErrors();
    clearPreview();
    clearAiResults();
    const typeInput = form.querySelector(`input[name="reportType"][value="${defaultType}"]`);
    if (typeInput) {
      typeInput.checked = true;
    }
    const dateInput = form.querySelector('#report-occurred-at');
    if (dateInput) {
      dateInput.value = toLocalDateTimeInputValue(new Date());
    }
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    const titleInput = form.querySelector('#report-title');
    if (titleInput) titleInput.focus();
  }

  function close() {
    clearPreview();
    clearAiResults();
    if (typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  cancelBtn.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', () => {
    clearPreview();
    clearAiResults();
  });

  return { open, close };
}
