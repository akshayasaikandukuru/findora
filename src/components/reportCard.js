/**
 * @fileoverview Accessible report card and report detail modal renderers.
 * Displays strictly public fields on cards and public detail views.
 * Private identifying details and contact info are loaded ONLY for the creator.
 */

import { findPotentialMatches } from '../services/matchingEngine.js';
import { clearElement, createEl, formatDateTime } from './domHelpers.js';

/**
 * Returns the badge CSS modifier for a report status.
 * @param {string} status
 * @returns {string}
 */
function getStatusBadgeClass(status) {
  if (status === 'RECOVERED') return 'badge badge--recovered';
  if (status === 'FOUND') return 'badge badge--found';
  return 'badge badge--lost';
}

/**
 * Populates a photo container from IndexedDB object URL or displays a clean
 * accessible placeholder (never a broken <img>).
 * @param {HTMLElement} container
 * @param {object} report
 * @param {object|null} photoStorage
 * @param {Array<string>} objectUrlsToRevoke
 */
async function attachLocalPhoto(container, report, photoStorage, objectUrlsToRevoke) {
  if (!report.hasPhoto) {
    container.appendChild(
      createEl('div', {
        className: 'photo-placeholder',
        text: 'No photo attached',
      })
    );
    return;
  }

  if (!photoStorage) {
    container.appendChild(
      createEl('div', {
        className: 'photo-placeholder photo-placeholder--device',
        text: 'Photo stored on creator device',
      })
    );
    return;
  }

  const record = await photoStorage.getPhoto(report.id);
  if (!record || !(record.blob instanceof Blob)) {
    container.appendChild(
      createEl('div', {
        className: 'photo-placeholder photo-placeholder--device',
        text: "Photo available only on creator's device",
      })
    );
    return;
  }

  const url = URL.createObjectURL(record.blob);
  objectUrlsToRevoke.push(url);
  const img = createEl('img', {
    className: 'report-card__img',
    attrs: {
      src: url,
      alt: `Photo of ${report.title}`,
      loading: 'lazy',
    },
  });
  img.addEventListener('error', () => {
    clearElement(container);
    container.appendChild(
      createEl('div', {
        className: 'photo-placeholder photo-placeholder--device',
        text: "Photo available only on creator's device",
      })
    );
  });
  clearElement(container);
  container.appendChild(img);
}

/**
 * Builds a single accessible report card <article>.
 * @param {object} report
 * @param {{
 *   currentUid: string|null,
 *   photoStorage: object|null,
 *   objectUrlsToRevoke: Array<string>,
 *   matchCount?: number,
 *   onSelect: (report: object) => void
 * }} context
 * @returns {HTMLElement}
 */
export function renderReportCard(report, context) {
  const { currentUid, photoStorage, objectUrlsToRevoke, matchCount = 0, onSelect } = context;
  const isOwner = Boolean(currentUid && report.creatorUid === currentUid);

  const mediaBox = createEl('div', { className: 'report-card__media' });
  attachLocalPhoto(mediaBox, report, photoStorage, objectUrlsToRevoke);

  const badges = createEl('div', {
    className: 'report-card__badges',
    children: [
      createEl('span', {
        className: getStatusBadgeClass(report.status),
        text: report.status || report.reportType,
      }),
      report.status === 'RECOVERED'
        ? createEl('span', {
            className: 'badge badge--neutral',
            text: `Originally ${report.reportType}`,
          })
        : null,
      matchCount > 0 && report.status !== 'RECOVERED'
        ? createEl('span', {
            className: 'badge badge--match',
            text: `${matchCount} Potential Match${matchCount === 1 ? '' : 'es'}`,
          })
        : null,
      isOwner
        ? createEl('span', {
            className: 'badge badge--owner',
            text: 'Your Report',
          })
        : null,
    ],
  });

  const metaList = createEl('dl', {
    className: 'report-card__meta',
    children: [
      createMetaPair('Category', report.category),
      createMetaPair('Colour', report.color),
      report.brand ? createMetaPair('Brand', report.brand) : null,
      createMetaPair('Location', report.location),
      createMetaPair('When', formatDateTime(report.occurredAt)),
    ],
  });

  const detailsBtn = createEl('button', {
    className: 'btn btn--secondary btn--sm',
    text: 'View Details',
    attrs: {
      type: 'button',
      'aria-label': `View details for ${report.title}`,
    },
    onClick: () => onSelect(report),
  });

  const cardBody = createEl('div', {
    className: 'report-card__body',
    children: [
      badges,
      createEl('h3', {
        className: 'report-card__title',
        text: report.title,
      }),
      createEl('p', {
        className: 'report-card__desc',
        text: report.publicDescription,
      }),
      metaList,
      createEl('div', {
        className: 'report-card__footer',
        children: [detailsBtn],
      }),
    ],
  });

  return createEl('article', {
    className: 'report-card',
    children: [mediaBox, cardBody],
  });
}

/**
 * Creates a `<dt>/<dd>` metadata row inside a `<dl>`.
 * @param {string} label
 * @param {string} value
 * @returns {DocumentFragment}
 */
function createMetaPair(label, value) {
  const frag = document.createDocumentFragment();
  frag.appendChild(createEl('dt', { text: label }));
  frag.appendChild(createEl('dd', { text: value || '—' }));
  return frag;
}

/**
 * Renders the accessible report detail view inside `#detail-dialog-content`.
 * @param {HTMLElement} container
 * @param {object} report
 * @param {{
 *   currentUid: string|null,
 *   photoStorage: object|null,
 *   objectUrlsToRevoke: Array<string>,
 *   allReports?: Array<object>,
 *   onSelectCandidate?: (candidate: object) => void,
 *   onLoadPrivate: (report: object) => Promise<object|null>,
 *   onToggleRecovered: (report: object) => Promise<void>,
 *   onDelete: (report: object) => Promise<void>,
 *   onClose: () => void
 * }} handlers
 */
export async function renderReportDetail(container, report, handlers) {
  clearElement(container);
  const {
    currentUid,
    photoStorage,
    objectUrlsToRevoke,
    allReports = [],
    onSelectCandidate,
    onLoadPrivate,
    onToggleRecovered,
    onDelete,
    onClose,
  } = handlers;

  const isOwner = Boolean(currentUid && report.creatorUid === currentUid);

  const header = createEl('div', {
    className: 'modal__header',
    children: [
      createEl('div', {
        children: [
          createEl('div', {
            className: 'report-card__badges',
            children: [
              createEl('span', {
                className: getStatusBadgeClass(report.status),
                text: report.status,
              }),
              createEl('span', {
                className: 'badge badge--neutral',
                text: report.reportType,
              }),
            ],
          }),
          createEl('h2', {
            id: 'detail-dialog-title',
            className: 'modal__title',
            text: report.title,
          }),
        ],
      }),
      createEl('button', {
        className: 'btn btn--ghost btn--icon',
        text: '✕',
        attrs: { type: 'button', 'aria-label': 'Close report details' },
        onClick: onClose,
      }),
    ],
  });

  const mediaWrap = createEl('div', { className: 'detail-media' });
  await attachLocalPhoto(mediaWrap, report, photoStorage, objectUrlsToRevoke);

  const publicList = createEl('dl', {
    className: 'detail-meta',
    children: [
      createMetaPair('Category', report.category),
      createMetaPair('Colour', report.color),
      createMetaPair('Brand', report.brand || 'Not specified'),
      createMetaPair('Approximate Location', report.location),
      createMetaPair('Date & Time', formatDateTime(report.occurredAt)),
      createMetaPair('Reported', formatDateTime(report.createdAt)),
    ],
  });

  const body = createEl('div', {
    className: 'modal__body',
    children: [
      mediaWrap,
      report.hasPhoto
        ? createEl('p', {
            className: 'helper-text',
            text: "Note: Photos are stored locally in the creator's browser (IndexedDB) and are not shared across devices.",
          })
        : null,
      createEl('section', {
        className: 'detail-section',
        children: [
          createEl('h3', { className: 'detail-section__heading', text: 'Public Description' }),
          createEl('p', { text: report.publicDescription }),
        ],
      }),
      publicList,
      report.aiAttributes
        ? createEl('section', {
            className: 'detail-section',
            children: [
              createEl('h3', {
                className: 'detail-section__heading',
                text: 'Extracted Identifying Attributes',
              }),
              createEl('div', {
                className: 'attribute-chips',
                children: [
                  report.aiAttributes.itemType
                    ? createEl('span', {
                        className: 'badge badge--neutral',
                        text: `Type: ${report.aiAttributes.itemType}`,
                      })
                    : null,
                  report.aiAttributes.primaryColor
                    ? createEl('span', {
                        className: 'badge badge--neutral',
                        text: `Primary: ${report.aiAttributes.primaryColor}`,
                      })
                    : null,
                  report.aiAttributes.secondaryColor
                    ? createEl('span', {
                        className: 'badge badge--neutral',
                        text: `Secondary: ${report.aiAttributes.secondaryColor}`,
                      })
                    : null,
                  report.aiAttributes.brand
                    ? createEl('span', {
                        className: 'badge badge--neutral',
                        text: `Brand: ${report.aiAttributes.brand}`,
                      })
                    : null,
                  ...(Array.isArray(report.aiAttributes.distinctiveFeatures)
                    ? report.aiAttributes.distinctiveFeatures.map((feat) =>
                        createEl('span', {
                          className: 'badge badge--neutral',
                          text: `Cue: ${feat}`,
                        })
                      )
                    : []),
                  createEl('span', {
                    className:
                      report.aiAttributes.analysisSource === 'gemini'
                        ? 'badge badge--found'
                        : 'badge badge--neutral',
                    text:
                      report.aiAttributes.analysisSource === 'gemini'
                        ? 'Extracted by Gemini AI'
                        : 'Extracted by Non-AI Fallback',
                  }),
                ],
              }),
            ],
          })
        : null,
      report.status !== 'RECOVERED'
        ? buildPotentialMatchesSection(report, allReports, onSelectCandidate)
        : null,
    ],
  });

  if (isOwner) {
    const privateSection = createEl('section', {
      className: 'detail-section detail-section--private',
      children: [
        createEl('h3', {
          className: 'detail-section__heading',
          text: 'Private Details (Visible Only to You)',
        }),
        createEl('p', {
          className: 'helper-text',
          text: 'Stored in privateReports and blocked from other users by Firestore rules.',
        }),
      ],
    });

    const privateBody = createEl('div', {
      className: 'private-details-box',
      text: 'Loading your private details...',
    });
    privateSection.appendChild(privateBody);
    body.appendChild(privateSection);

    onLoadPrivate(report)
      .then((priv) => {
        clearElement(privateBody);
        if (!priv) {
          privateBody.textContent = 'No private record found for this report.';
          return;
        }
        privateBody.appendChild(
          createEl('dl', {
            className: 'detail-meta',
            children: [
              createMetaPair('Private Identifying Details', priv.hiddenDetails),
              createMetaPair(
                'Verification Clues',
                priv.privateClues || 'None added'
              ),
              createMetaPair('Contact Information', priv.contactInfo),
            ],
          })
        );
      })
      .catch((err) => {
        clearElement(privateBody);
        privateBody.appendChild(
          createEl('p', {
            className: 'inline-error',
            text: err?.message || 'Unable to load private details.',
          })
        );
      });

    const actionStatus = createEl('p', {
      className: 'inline-error',
      attrs: { role: 'alert', hidden: true },
    });

    const isRecovered = report.status === 'RECOVERED';
    const toggleBtn = createEl('button', {
      className: 'btn btn--primary',
      text: isRecovered
        ? `Reopen as ${report.reportType}`
        : 'Mark as Recovered',
      attrs: { type: 'button' },
      onClick: async () => {
        toggleBtn.disabled = true;
        actionStatus.hidden = true;
        try {
          await onToggleRecovered(report);
        } catch (err) {
          actionStatus.textContent = err?.message || 'Could not update status.';
          actionStatus.hidden = false;
          toggleBtn.disabled = false;
        }
      },
    });

    let confirmDelete = false;
    const deleteBtn = createEl('button', {
      className: 'btn btn--danger',
      text: 'Delete Report',
      attrs: { type: 'button' },
      onClick: async () => {
        if (!confirmDelete) {
          confirmDelete = true;
          deleteBtn.textContent = 'Confirm Delete';
          return;
        }
        deleteBtn.disabled = true;
        actionStatus.hidden = true;
        try {
          await onDelete(report);
        } catch (err) {
          actionStatus.textContent = err?.message || 'Could not delete report.';
          actionStatus.hidden = false;
          deleteBtn.disabled = false;
          confirmDelete = false;
          deleteBtn.textContent = 'Delete Report';
        }
      },
    });

    body.appendChild(actionStatus);
    body.appendChild(
      createEl('div', {
        className: 'modal__actions',
        children: [toggleBtn, deleteBtn],
      })
    );
  } else {
    body.appendChild(
      createEl('section', {
        className: 'detail-section detail-section--notice',
        children: [
          createEl('h3', {
            className: 'detail-section__heading',
            text: 'Ownership & Contact Privacy',
          }),
          createEl('p', {
            text: 'Private identifying details and contact information are hidden to protect privacy. Guided AI matching and ownership verification will be added in later milestones.',
          }),
        ],
      })
    );
  }

  container.appendChild(header);
  container.appendChild(body);
}

/**
 * Renders transparent potential match suggestions for active LOST/FOUND reports.
 * Never displays private details and always labels results as unverified suggestions.
 * @param {object} report
 * @param {Array<object>} allReports
 * @param {Function|undefined} onSelectCandidate
 * @returns {HTMLElement}
 */
function buildPotentialMatchesSection(report, allReports, onSelectCandidate) {
  const matches = findPotentialMatches(report, allReports, { limit: 3 });

  const section = createEl('section', {
    className: 'detail-section detail-section--matches',
    children: [
      createEl('h3', {
        className: 'detail-section__heading',
        text: 'Potential Matches (Unverified Suggestions)',
      }),
      createEl('p', {
        className: 'helper-text',
        text:
          matches.length > 0
            ? 'Ranked by public attribute overlap (category, name/type, colour, brand, features, description, location). Not confirmed ownership.'
            : 'No strong potential matches found among current active reports yet.',
      }),
    ],
  });

  if (matches.length === 0) {
    return section;
  }

  const list = createEl('div', { className: 'match-list' });

  for (const match of matches) {
    const reasonsList = createEl('ul', {
      className: 'match-reasons',
      children: match.reasons.map((reason) => createEl('li', { text: reason })),
    });

    const headerRow = createEl('div', {
      className: 'match-item__header',
      children: [
        createEl('div', {
          children: [
            createEl('span', {
              className: getStatusBadgeClass(match.candidateType),
              text: match.candidateType,
            }),
            createEl('strong', {
              className: 'match-item__title',
              text: ` ${match.candidateTitle}`,
            }),
          ],
        }),
        createEl('span', {
          className: 'badge badge--match',
          text: `${match.matchPercentage}% — ${match.confidenceLabel}`,
        }),
      ],
    });

    const item = createEl('article', {
      className: 'match-item',
      children: [
        headerRow,
        match.candidateLocation
          ? createEl('p', {
              className: 'helper-text',
              text: `Location: ${match.candidateLocation}`,
            })
          : null,
        reasonsList,
        createEl('div', {
          className: 'match-item__footer',
          children: [
            createEl('span', {
              className: 'helper-text',
              text: match.uncertaintyNote,
            }),
            typeof onSelectCandidate === 'function' && match.candidateReport
              ? createEl('button', {
                  className: 'btn btn--secondary btn--sm',
                  text: 'View Candidate',
                  attrs: { type: 'button' },
                  onClick: () => onSelectCandidate(match.candidateReport),
                })
              : null,
          ],
        }),
      ],
    });

    list.appendChild(item);
  }

  section.appendChild(list);
  return section;
}

/**
 * Renders a report into the detail dialog, opens it only if not already open
 * (preventing `InvalidStateError` when navigating via "View Candidate"),
 * and resets the dialog scroll position to the top.
 * @param {HTMLDialogElement} dialog
 * @param {HTMLElement} container
 * @param {object} report
 * @param {object} handlers
 * @returns {Promise<void>}
 */
export async function openDetailDialog(dialog, container, report, handlers) {
  await renderReportDetail(container, report, handlers);

  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) {
      dialog.showModal();
    }
  } else {
    dialog.setAttribute('open', '');
  }

  dialog.scrollTop = 0;
  if (container) {
    container.scrollTop = 0;
  }
}
