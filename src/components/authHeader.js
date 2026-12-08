/**
 * @fileoverview Header authentication & connection visibility controller.
 * Keeps UI state transitions for Sign In, Sign Out, User Label, Connection Pill,
 * and Demo Mode banner deterministic and directly testable.
 */

/**
 * Applies visibility and labels across header auth controls and Demo Mode banner.
 * @param {{
 *   connectionPill: HTMLElement,
 *   demoBanner: HTMLElement,
 *   authUserLabel: HTMLElement,
 *   openAuthBtn: HTMLElement,
 *   signOutBtn: HTMLElement
 * }} elements
 * @param {{ mode: 'connecting'|'firebase'|'demo'|'error', user: object|null }} state
 */
export function applyHeaderAuthState(elements, { mode, user }) {
  const {
    connectionPill,
    demoBanner,
    authUserLabel,
    openAuthBtn,
    signOutBtn,
  } = elements;

  const setPill = (variant, label) => {
    connectionPill.textContent = label;
    connectionPill.className = 'connection-pill';
    if (variant === 'firebase') {
      connectionPill.classList.add('connection-pill--firebase');
    } else if (variant === 'demo') {
      connectionPill.classList.add('connection-pill--demo');
    } else if (variant === 'error') {
      connectionPill.classList.add('connection-pill--error');
    }
  };

  if (mode === 'demo') {
    setPill('demo', 'Demo Mode (Local Only)');
    demoBanner.hidden = false;
    authUserLabel.textContent = '';
    authUserLabel.hidden = true;
    openAuthBtn.hidden = true;
    signOutBtn.hidden = true;
    return;
  }

  // Never show Demo Mode banner when Firebase is configured/active, connecting, or error
  demoBanner.hidden = true;

  if (mode === 'error') {
    setPill('error', 'Firebase Connection Error');
    authUserLabel.textContent = '';
    authUserLabel.hidden = true;
    openAuthBtn.hidden = true;
    signOutBtn.hidden = true;
    return;
  }

  if (mode === 'connecting') {
    setPill('connecting', 'Connecting...');
    authUserLabel.textContent = '';
    authUserLabel.hidden = true;
    openAuthBtn.hidden = true;
    signOutBtn.hidden = true;
    return;
  }

  // mode === 'firebase'
  if (user) {
    const label =
      user.displayName || user.email || `${String(user.uid || '').slice(0, 6)}...`;
    authUserLabel.textContent = `Signed in: ${label}`;
    authUserLabel.hidden = false;
    openAuthBtn.hidden = true;
    signOutBtn.hidden = false;
    setPill('firebase', 'Firebase Connected');
  } else {
    authUserLabel.textContent = '';
    authUserLabel.hidden = true;
    openAuthBtn.hidden = false;
    signOutBtn.hidden = true;
    setPill('connecting', 'Signed Out');
  }
}
