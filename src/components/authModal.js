/**
 * @fileoverview Accessible Email/Password & Google Sign-In modal controller.
 * Keeps UI state, validation, loading indicators, and error reporting separate
 * from `main.js`.
 */

import { validateAuthCredentials } from '../services/firebaseClient.js';

/**
 * Initializes the authentication modal dialog and returns open/close controls.
 * @param {{
 *   dialog: HTMLDialogElement,
 *   form: HTMLFormElement,
 *   onEmailLogin: (creds: { email: string, password: string }) => Promise<void>,
 *   onEmailRegister: (creds: { email: string, password: string, displayName: string }) => Promise<void>,
 *   onGoogleLogin: () => Promise<void>
 * }} options
 * @returns {{ open: (initialMode?: 'login'|'register') => void, close: () => void }}
 */
export function initAuthModal({
  dialog,
  form,
  onEmailLogin,
  onEmailRegister,
  onGoogleLogin,
}) {
  const titleEl = dialog.querySelector('#auth-dialog-title');
  const subtitleEl = dialog.querySelector('#auth-dialog-subtitle');
  const closeBtn = dialog.querySelector('#close-auth-dialog-btn');
  const cancelBtn = dialog.querySelector('#cancel-auth-btn');
  const modeLoginBtn = dialog.querySelector('#auth-mode-login');
  const modeRegisterBtn = dialog.querySelector('#auth-mode-register');
  const nameGroup = dialog.querySelector('#auth-name-group');
  const nameInput = form.querySelector('#auth-display-name');
  const emailInput = form.querySelector('#auth-email');
  const passwordInput = form.querySelector('#auth-password');
  const submitBtn = form.querySelector('#auth-submit-btn');
  const googleBtn = dialog.querySelector('#btn-google-signin');
  const errorAlert = form.querySelector('#auth-error-alert');

  let mode = 'login'; // 'login' | 'register'
  let isBusy = false;

  function clearError() {
    if (errorAlert) {
      errorAlert.textContent = '';
      errorAlert.hidden = true;
    }
    if (emailInput) emailInput.removeAttribute('aria-invalid');
    if (passwordInput) passwordInput.removeAttribute('aria-invalid');
  }

  function showError(message) {
    if (errorAlert) {
      errorAlert.textContent = message;
      errorAlert.hidden = false;
    }
  }

  function setBusy(busy, label = '') {
    isBusy = busy;
    if (submitBtn) {
      submitBtn.disabled = busy;
      submitBtn.textContent =
        busy && label
          ? label
          : mode === 'register'
            ? 'Create Account'
            : 'Sign In';
    }
    if (googleBtn) googleBtn.disabled = busy;
    if (modeLoginBtn) modeLoginBtn.disabled = busy;
    if (modeRegisterBtn) modeRegisterBtn.disabled = busy;
  }

  function setMode(nextMode) {
    mode = nextMode === 'register' ? 'register' : 'login';
    clearError();

    const isRegister = mode === 'register';
    if (modeLoginBtn) {
      modeLoginBtn.setAttribute('aria-pressed', String(!isRegister));
      modeLoginBtn.className = !isRegister ? 'btn btn--primary btn--sm' : 'btn btn--secondary btn--sm';
    }
    if (modeRegisterBtn) {
      modeRegisterBtn.setAttribute('aria-pressed', String(isRegister));
      modeRegisterBtn.className = isRegister ? 'btn btn--primary btn--sm' : 'btn btn--secondary btn--sm';
    }
    if (nameGroup) {
      nameGroup.hidden = !isRegister;
    }
    if (titleEl) {
      titleEl.textContent = isRegister ? 'Create Findora Account' : 'Sign In to Findora';
    }
    if (subtitleEl) {
      subtitleEl.textContent = isRegister
        ? 'Register with your email and password to post and track campus reports.'
        : 'Sign in with your account to view and manage campus reports.';
    }
    if (passwordInput) {
      passwordInput.setAttribute(
        'autocomplete',
        isRegister ? 'new-password' : 'current-password'
      );
    }
    setBusy(false);
  }

  if (modeLoginBtn) {
    modeLoginBtn.addEventListener('click', () => setMode('login'));
  }
  if (modeRegisterBtn) {
    modeRegisterBtn.addEventListener('click', () => setMode('register'));
  }

  if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
      if (isBusy) return;
      clearError();
      setBusy(true, 'Connecting to Google...');

      try {
        await onGoogleLogin();
        close();
      } catch (err) {
        showError(err?.message || 'Google sign-in failed.');
      } finally {
        setBusy(false);
      }
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isBusy) return;
    clearError();

    const email = String(emailInput?.value || '');
    const password = String(passwordInput?.value || '');
    const displayName = String(nameInput?.value || '');

    try {
      validateAuthCredentials(email, password);
    } catch (validationErr) {
      showError(validationErr.message);
      if (emailInput && validationErr.message.toLowerCase().includes('email')) {
        emailInput.setAttribute('aria-invalid', 'true');
        emailInput.focus();
      } else if (passwordInput) {
        passwordInput.setAttribute('aria-invalid', 'true');
        passwordInput.focus();
      }
      return;
    }

    setBusy(true, mode === 'register' ? 'Creating Account...' : 'Signing In...');

    try {
      if (mode === 'register') {
        await onEmailRegister({ email, password, displayName });
      } else {
        await onEmailLogin({ email, password });
      }
      close();
    } catch (err) {
      showError(err?.message || 'Authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  });

  function open(initialMode = 'login') {
    form.reset();
    setMode(initialMode);
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    if (emailInput) emailInput.focus();
  }

  function close() {
    clearError();
    setBusy(false);
    if (typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  if (closeBtn) closeBtn.addEventListener('click', close);
  if (cancelBtn) cancelBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', () => {
    clearError();
    setBusy(false);
  });

  return { open, close, setMode };
}
