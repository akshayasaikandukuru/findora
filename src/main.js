/**
 * @fileoverview Findora main application controller.
 * Wires Firebase initialization, Email/Password & Google Authentication
 * (or clearly labeled Demo Mode), Cloud Firestore report persistence,
 * IndexedDB device-local photo storage, and accessible UI interactions.
 */

import { applyHeaderAuthState } from './components/authHeader.js';
import { initAuthModal } from './components/authModal.js';
import { clearElement, createEl } from './components/domHelpers.js';
import { openDetailDialog, renderReportCard } from './components/reportCard.js';
import { initReportFormModal } from './components/reportForm.js';
import { isFirebaseConfigured } from './services/firebaseConfig.js';
import {
  initializeFirebaseServices,
  loginWithEmail,
  loginWithGoogle,
  logoutUser,
  registerWithEmail,
  subscribeToAuthState,
} from './services/firebaseClient.js';
import { findPotentialMatches } from './services/matchingEngine.js';
import { localPhotoStorage } from './services/photoStorage.js';
import {
  createDemoStorageAdapter,
  createFirestoreAdapter,
  REPORT_LOAD_TIMEOUT_MS,
  ReportRepository,
  withTimeout,
} from './services/reportRepository.js';
import {
  computeSummaryCounts,
  filterReports,
  ITEM_CATEGORIES,
} from './services/validation.js';

const state = {
  mode: 'connecting', // 'connecting' | 'firebase' | 'demo' | 'error'
  uid: null,
  user: null,
  firebase: null,
  reports: [],
  isLoading: true,
  loadError: null,
  filters: {
    query: '',
    type: 'ALL',
    category: 'ALL',
  },
  repository: null,
  unsubscribeAuth: null,
  activeObjectUrls: [],
};

// DOM References
const connectionPill = document.getElementById('connection-pill');
const authUserLabel = document.getElementById('auth-user-label');
const openAuthBtn = document.getElementById('btn-open-auth');
const signOutBtn = document.getElementById('btn-sign-out');
const demoBanner = document.getElementById('demo-banner');
const statusBanner = document.getElementById('status-banner');
const statusBannerText = document.getElementById('status-banner-text');
const retryConnectionBtn = document.getElementById('retry-connection-btn');

const countLostEl = document.getElementById('count-lost');
const countFoundEl = document.getElementById('count-found');
const countRecoveredEl = document.getElementById('count-recovered');

const searchInput = document.getElementById('search-input');
const filterTypeSelect = document.getElementById('filter-type');
const filterCategorySelect = document.getElementById('filter-category');
const clearFiltersBtn = document.getElementById('clear-filters-btn');

const reportsContainer = document.getElementById('reports-container');
const resultsCountEl = document.getElementById('results-count');

const reportLostBtn = document.getElementById('btn-report-lost');
const reportFoundBtn = document.getElementById('btn-report-found');

const reportDialog = document.getElementById('report-dialog');
const reportForm = document.getElementById('report-form');
const detailDialog = document.getElementById('detail-dialog');
const detailDialogContent = document.getElementById('detail-dialog-content');
const authDialog = document.getElementById('auth-dialog');
const authForm = document.getElementById('auth-form');

/**
 * Populates the category filter dropdown safely.
 */
function populateCategoryFilter() {
  for (const cat of ITEM_CATEGORIES) {
    filterCategorySelect.appendChild(
      createEl('option', { text: cat, attrs: { value: cat } })
    );
  }
}

/**
 * Revokes previously allocated object URLs for card/modal photo thumbnails.
 */
function revokeActiveObjectUrls() {
  while (state.activeObjectUrls.length > 0) {
    const url = state.activeObjectUrls.pop();
    URL.revokeObjectURL(url);
  }
}

/**
 * Updates the top-right connection status badge and Demo Mode banner.
 * @param {'connecting'|'firebase'|'demo'|'error'} mode
 * @param {string} label
 */
function setConnectionIndicator(variant, label) {
  connectionPill.textContent = label;
  connectionPill.className = 'connection-pill';

  if (variant === 'firebase') {
    connectionPill.classList.add('connection-pill--firebase');
    demoBanner.hidden = true;
  } else if (variant === 'demo') {
    connectionPill.classList.add('connection-pill--demo');
    demoBanner.hidden = false;
  } else if (variant === 'error') {
    connectionPill.classList.add('connection-pill--error');
    demoBanner.hidden = true;
  } else {
    demoBanner.hidden = true;
  }
}

/**
 * Displays a status banner message (success or real error).
 * @param {'error'|'success'|'none'} kind
 * @param {string} [message]
 * @param {boolean} [showRetry]
 */
function showStatusBanner(kind, message = '', showRetry = false) {
  if (kind === 'none') {
    statusBanner.hidden = true;
    statusBannerText.textContent = '';
    retryConnectionBtn.hidden = true;
    return;
  }

  statusBanner.className = `banner banner--${kind}`;
  statusBannerText.textContent = message;
  statusBanner.hidden = false;
  retryConnectionBtn.hidden = !showRetry;
}

/**
 * Updates dashboard summary counters and renders filtered report cards.
 */
function renderDashboard() {
  const counts = computeSummaryCounts(state.reports);
  countLostEl.textContent = String(counts.lostCount);
  countFoundEl.textContent = String(counts.foundCount);
  countRecoveredEl.textContent = String(counts.recoveredCount);

  revokeActiveObjectUrls();
  clearElement(reportsContainer);

  if (state.isLoading) {
    resultsCountEl.textContent = 'Loading reports...';
    reportsContainer.appendChild(
      createEl('div', {
        className: 'state-box form-grid--full',
        children: [
          createEl('h3', { text: 'Loading campus reports...' }),
          createEl('p', { text: 'Connecting to your active data store.' }),
        ],
      })
    );
    return;
  }

  if (state.mode === 'error' && !state.repository) {
    resultsCountEl.textContent = 'Connection unavailable';
    reportsContainer.appendChild(
      createEl('div', {
        className: 'state-box form-grid--full',
        children: [
          createEl('h3', { text: 'Unable to connect to Firebase' }),
          createEl('p', {
            text: 'Check your Firebase Console configuration and network connection, then retry.',
          }),
        ],
      })
    );
    return;
  }

  if (state.mode === 'firebase' && !state.uid) {
    resultsCountEl.textContent = 'Sign in required';
    reportsContainer.appendChild(
      createEl('div', {
        className: 'state-box form-grid--full',
        children: [
          createEl('h3', { text: 'Sign in to view and submit campus reports' }),
          createEl('p', {
            text: 'Sign in with Email/Password or Google to access shared Cloud Firestore Lost & Found reports.',
          }),
          createEl('button', {
            className: 'btn btn--primary',
            text: 'Sign In / Create Account',
            attrs: { type: 'button' },
            onClick: () => authModal.open('login'),
          }),
        ],
      })
    );
    return;
  }

  if (state.loadError && state.reports.length === 0) {
    resultsCountEl.textContent = 'Unable to load reports';
    reportsContainer.appendChild(
      createEl('div', {
        className: 'state-box form-grid--full',
        children: [
          createEl('h3', { text: 'Unable to load campus reports' }),
          createEl('p', { text: state.loadError }),
          createEl('button', {
            className: 'btn btn--secondary',
            text: 'Retry Loading Reports',
            attrs: { type: 'button' },
            onClick: refreshReports,
          }),
        ],
      })
    );
    return;
  }

  const filtered = filterReports(state.reports, state.filters);
  const total = state.reports.length;
  resultsCountEl.textContent =
    filtered.length === total
      ? `Showing ${total} report${total === 1 ? '' : 's'}`
      : `Showing ${filtered.length} of ${total} report${total === 1 ? '' : 's'}`;

  if (total === 0) {
    reportsContainer.appendChild(
      createEl('div', {
        className: 'state-box form-grid--full',
        children: [
          createEl('h3', { text: 'No lost or found reports yet' }),
          createEl('p', {
            text: 'Use "Report Lost Item" or "Report Found Item" above to create the first campus report.',
          }),
        ],
      })
    );
    return;
  }

  if (filtered.length === 0) {
    reportsContainer.appendChild(
      createEl('div', {
        className: 'state-box form-grid--full',
        children: [
          createEl('h3', { text: 'No reports match your search or filters' }),
          createEl('p', { text: 'Try clearing your filters or searching with different keywords.' }),
          createEl('button', {
            className: 'btn btn--secondary',
            text: 'Reset Filters',
            attrs: { type: 'button' },
            onClick: resetFilters,
          }),
        ],
      })
    );
    return;
  }

  for (const report of filtered) {
    const matchCount =
      report.status === 'RECOVERED'
        ? 0
        : findPotentialMatches(report, state.reports, { limit: 5 }).length;

    reportsContainer.appendChild(
      renderReportCard(report, {
        currentUid: state.uid,
        photoStorage: localPhotoStorage,
        objectUrlsToRevoke: state.activeObjectUrls,
        matchCount,
        onSelect: openReportDetailModal,
      })
    );
  }
}

/**
 * Resets search and filter inputs to defaults.
 */
function resetFilters() {
  state.filters = { query: '', type: 'ALL', category: 'ALL' };
  searchInput.value = '';
  filterTypeSelect.value = 'ALL';
  filterCategorySelect.value = 'ALL';
  renderDashboard();
}

/**
 * Loads public reports from the active repository without faking success on error.
 */
async function refreshReports() {
  if (!state.repository) return;
  state.isLoading = true;
  state.loadError = null;
  renderDashboard();

  try {
    state.reports = await withTimeout(
      state.repository.listPublicReports(),
      REPORT_LOAD_TIMEOUT_MS,
      'Timed out loading reports from Cloud Firestore. Check your connection and verify that Cloud Firestore and firestore.rules are configured, then retry.'
    );
    state.isLoading = false;
    state.loadError = null;
    renderDashboard();
  } catch (error) {
    state.isLoading = false;
    state.loadError =
      error?.message || 'Permission or network error while loading reports.';
    renderDashboard();
    showStatusBanner(
      'error',
      `Failed to load reports from ${
        state.mode === 'firebase' ? 'Cloud Firestore' : 'local storage'
      }: ${state.loadError}`,
      state.mode === 'firebase'
    );
  }
}

/**
 * Opens the accessible detail dialog for a selected public report.
 * @param {object} report
 */
async function openReportDetailModal(report) {
  const closeDetail = () => {
    if (typeof detailDialog.close === 'function' && detailDialog.open) {
      detailDialog.close();
    } else {
      detailDialog.removeAttribute('open');
    }
  };

  await openDetailDialog(detailDialog, detailDialogContent, report, {
    currentUid: state.uid,
    photoStorage: localPhotoStorage,
    objectUrlsToRevoke: state.activeObjectUrls,
    allReports: state.reports,
    onSelectCandidate: (candidate) => openReportDetailModal(candidate),
    onLoadPrivate: (rep) => state.repository.getOwnPrivateReport(rep),
    onToggleRecovered: async (rep) => {
      const nextStatus = rep.status === 'RECOVERED' ? rep.reportType : 'RECOVERED';
      await state.repository.updateStatus(rep, nextStatus);
      closeDetail();
      await refreshReports();
      showStatusBanner('success', `Report "${rep.title}" marked as ${nextStatus}.`);
    },
    onDelete: async (rep) => {
      await state.repository.deleteReport(rep);
      closeDetail();
      await refreshReports();
      showStatusBanner('success', `Report "${rep.title}" deleted.`);
    },
    onClose: closeDetail,
  });
}

/**
 * Updates header auth UI elements based on current Firebase/Demo auth state.
 */
function updateAuthHeaderControls() {
  applyHeaderAuthState(
    {
      connectionPill,
      demoBanner,
      authUserLabel,
      openAuthBtn,
      signOutBtn,
    },
    { mode: state.mode, user: state.user }
  );
}

/**
 * Applies an updated Firebase Auth user session and refreshes Firestore reports.
 * @param {object|null} user
 */
async function applyFirebaseUserSession(user) {
  const prevUid = state.uid;
  state.user = user || null;
  state.uid = user ? user.uid : null;
  updateAuthHeaderControls();

  if (!user) {
    state.reports = [];
    state.loadError = null;
    state.isLoading = false;
    renderDashboard();
    return;
  }

  if (prevUid !== user.uid || state.reports.length === 0) {
    await refreshReports();
  }
}

/**
 * Initializes Firebase (when configured) or enters explicitly labeled Demo Mode.
 */
async function bootstrapApp() {
  if (state.unsubscribeAuth) {
    state.unsubscribeAuth();
    state.unsubscribeAuth = null;
  }

  state.mode = 'connecting';
  state.isLoading = true;
  state.loadError = null;
  state.user = null;
  state.uid = null;
  state.firebase = null;
  showStatusBanner('none');
  setConnectionIndicator('connecting', 'Connecting...');
  updateAuthHeaderControls();
  renderDashboard();

  if (!isFirebaseConfigured()) {
    state.mode = 'demo';
    const demoAdapter = createDemoStorageAdapter();
    state.uid = demoAdapter.getOrCreateDemoUid();
    state.repository = new ReportRepository({
      mode: 'demo',
      adapter: demoAdapter,
      photoStorage: localPhotoStorage,
      getUid: () => state.uid,
    });
    setConnectionIndicator('demo', 'Demo Mode (Local Only)');
    updateAuthHeaderControls();
    reportLostBtn.disabled = false;
    reportFoundBtn.disabled = false;
    await refreshReports();
    return;
  }

  try {
    const fb = await initializeFirebaseServices();
    state.firebase = fb;
    state.mode = 'firebase';
    state.repository = new ReportRepository({
      mode: 'firebase',
      adapter: createFirestoreAdapter({ db: fb.db, firestoreSdk: fb.firestoreSdk }),
      photoStorage: localPhotoStorage,
      getUid: () => state.uid,
    });

    let initialHandled = false;
    const { initialUser, unsubscribe } = await subscribeToAuthState(
      fb.auth,
      fb.authSdk,
      (updatedUser, authError) => {
        if (authError) {
          setConnectionIndicator('error', 'Auth Error');
          showStatusBanner('error', authError.message, true);
          return;
        }
        if (!initialHandled) return;
        applyFirebaseUserSession(updatedUser);
      }
    );

    initialHandled = true;
    state.unsubscribeAuth = unsubscribe;
    reportLostBtn.disabled = false;
    reportFoundBtn.disabled = false;
    await applyFirebaseUserSession(initialUser);
  } catch (error) {
    state.mode = 'error';
    state.repository = null;
    state.firebase = null;
    state.isLoading = false;
    reportLostBtn.disabled = true;
    reportFoundBtn.disabled = true;
    setConnectionIndicator('error', 'Firebase Connection Error');
    updateAuthHeaderControls();
    showStatusBanner(
      'error',
      error?.message || 'Unable to initialize Firebase Authentication or Firestore.',
      true
    );
    renderDashboard();
  }
}

// Wire Auth Modal
const authModal = initAuthModal({
  dialog: authDialog,
  form: authForm,
  onEmailLogin: async ({ email, password }) => {
    if (!state.firebase) throw new Error('Firebase is not initialized.');
    const user = await loginWithEmail(state.firebase.auth, state.firebase.authSdk, {
      email,
      password,
    });
    showStatusBanner('success', `Signed in as ${user.email || 'user'}.`);
  },
  onEmailRegister: async ({ email, password, displayName }) => {
    if (!state.firebase) throw new Error('Firebase is not initialized.');
    const user = await registerWithEmail(state.firebase.auth, state.firebase.authSdk, {
      email,
      password,
      displayName,
    });
    showStatusBanner('success', `Account created for ${user.email || 'user'}.`);
  },
  onGoogleLogin: async () => {
    if (!state.firebase) throw new Error('Firebase is not initialized.');
    const user = await loginWithGoogle(state.firebase.auth, state.firebase.authSdk);
    showStatusBanner(
      'success',
      `Signed in with Google as ${user.displayName || user.email || 'user'}.`
    );
  },
});

// Wire Form Modal
const reportFormModal = initReportFormModal({
  dialog: reportDialog,
  form: reportForm,
  onSubmitReport: async (rawInput, compressedPhoto) => {
    if (!state.repository) {
      throw new Error('Cannot submit report while disconnected from storage.');
    }

    try {
      const created = await state.repository.createReport(rawInput, compressedPhoto);
      await refreshReports();
      showStatusBanner(
        'success',
        state.mode === 'demo'
          ? `Report "${created.title}" saved in Demo Mode (local browser only).`
          : `Report "${created.title}" saved to Cloud Firestore.`
      );
    } catch (err) {
      // Partial save: metadata succeeded in Firestore/localStorage, IndexedDB photo save failed.
      if (err?.partialReport) {
        await refreshReports();
      }
      throw err;
    }
  },
});

function handleOpenReportForm(defaultType) {
  if (state.mode === 'firebase' && !state.uid) {
    showStatusBanner('error', 'Please sign in first to submit a Lost or Found report.');
    authModal.open('login');
    return;
  }
  reportFormModal.open(defaultType);
}

// Event Listeners
populateCategoryFilter();

openAuthBtn.addEventListener('click', () => authModal.open('login'));
signOutBtn.addEventListener('click', async () => {
  if (!state.firebase) return;
  try {
    signOutBtn.disabled = true;
    await logoutUser(state.firebase.auth, state.firebase.authSdk);
    showStatusBanner('success', 'Signed out successfully.');
  } catch (err) {
    showStatusBanner('error', err?.message || 'Unable to sign out.');
  } finally {
    signOutBtn.disabled = false;
  }
});

reportLostBtn.addEventListener('click', () => handleOpenReportForm('LOST'));
reportFoundBtn.addEventListener('click', () => handleOpenReportForm('FOUND'));
retryConnectionBtn.addEventListener('click', bootstrapApp);

searchInput.addEventListener('input', (e) => {
  state.filters.query = e.target.value;
  renderDashboard();
});

filterTypeSelect.addEventListener('change', (e) => {
  state.filters.type = e.target.value;
  renderDashboard();
});

filterCategorySelect.addEventListener('change', (e) => {
  state.filters.category = e.target.value;
  renderDashboard();
});

clearFiltersBtn.addEventListener('click', resetFilters);

bootstrapApp();
