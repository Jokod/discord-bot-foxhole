import { nextTick, onUnmounted, watch, type Ref } from 'vue';

const FOCUSABLE = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled]):not([type="hidden"])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])',
].join(',');

// Open dialogs, oldest first. Only the topmost one reacts to the keyboard
// (e.g. a modal opened from the drawer must not close the drawer on Esc).
const stack: symbol[] = [];

function focusables(root: HTMLElement): HTMLElement[] {
	return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
		.filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
}

/**
 * Keyboard behaviour shared by modals and the drawer: focus moves into the dialog on open,
 * Tab stays inside it, Esc calls `onEscape` (when given) and focus returns to the opener on close.
 */
export function useDialogA11y(
	container: Ref<HTMLElement | null>,
	isOpen: () => boolean,
	onEscape?: () => void,
) {
	const id = Symbol('dialog');
	let opener: HTMLElement | null = null;

	function onKeydown(event: KeyboardEvent) {
		if (stack[stack.length - 1] !== id) return;
		if (event.key === 'Escape' && onEscape) {
			event.preventDefault();
			onEscape();
			return;
		}
		if (event.key !== 'Tab') return;
		const root = container.value;
		if (!root) return;
		const items = focusables(root);
		if (!items.length) {
			event.preventDefault();
			root.focus();
			return;
		}
		const first = items[0];
		const last = items[items.length - 1];
		const active = document.activeElement;
		if (event.shiftKey && (active === first || !root.contains(active))) {
			event.preventDefault();
			last.focus();
		}
		else if (!event.shiftKey && (active === last || !root.contains(active))) {
			event.preventDefault();
			first.focus();
		}
	}

	function release() {
		const at = stack.indexOf(id);
		if (at === -1) return;
		stack.splice(at, 1);
		document.removeEventListener('keydown', onKeydown);
		opener?.focus?.();
		opener = null;
	}

	watch(isOpen, async (open) => {
		if (!open) {
			release();
			return;
		}
		if (stack.includes(id)) return;
		opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		document.addEventListener('keydown', onKeydown);
		stack.push(id);
		await nextTick();
		const root = container.value;
		if (!root) return;
		(focusables(root)[0] ?? root).focus();
	}, { immediate: true });

	onUnmounted(release);
}
