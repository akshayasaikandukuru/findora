/**
 * @fileoverview Safe DOM construction helpers.
 * All dynamic text is assigned exclusively via `textContent` to prevent XSS.
 */

/**
 * Creates a DOM element with safe attributes, text content, and children.
 * @param {string} tag
 * @param {{
 *   className?: string,
 *   text?: string,
 *   attrs?: Record<string, string|boolean|number|undefined>,
 *   onClick?: (event: MouseEvent) => void,
 *   children?: Array<Node|string|null|undefined>
 * }} [options]
 * @returns {HTMLElement}
 */
export function createEl(tag, options = {}) {
  const el = document.createElement(tag);

  if (options.className) {
    el.className = options.className;
  }

  if (options.text !== undefined && options.text !== null) {
    el.textContent = String(options.text);
  }

  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (value === true) {
        el.setAttribute(key, '');
      } else {
        el.setAttribute(key, String(value));
      }
    }
  }

  if (typeof options.onClick === 'function') {
    el.addEventListener('click', options.onClick);
  }

  if (Array.isArray(options.children)) {
    for (const child of options.children) {
      if (child === null || child === undefined) continue;
      if (typeof child === 'string') {
        el.appendChild(document.createTextNode(child));
      } else {
        el.appendChild(child);
      }
    }
  }

  return el;
}

/**
 * Removes all child nodes from a container element safely.
 * @param {HTMLElement} container
 */
export function clearElement(container) {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

/**
 * Formats an ISO timestamp into a concise, readable local date/time string.
 * @param {string} isoString
 * @returns {string}
 */
export function formatDateTime(isoString) {
  if (!isoString) return 'Unknown date';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}
