import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { useDialogA11y } from './useDialogA11y';

function makeDialog(onEscape?: () => void) {
	const open = ref(false);
	const Comp = defineComponent({
		setup() {
			const card = ref<HTMLElement | null>(null);
			useDialogA11y(card, () => open.value, onEscape);
			return () => h('div', [
				h('button', { id: 'opener' }, 'open'),
				open.value
					? h('div', { ref: card, tabindex: -1, id: 'card' }, [
						h('button', { id: 'first' }, 'a'),
						h('button', { id: 'last' }, 'b'),
					])
					: null,
			]);
		},
	});
	return { open, Comp };
}

const key = (k: string, opts: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...opts }));

describe('useDialogA11y', () => {
	afterEach(() => { document.body.innerHTML = ''; });

	it('focuses the first control on open, traps Tab, restores focus on close', async () => {
		const { open, Comp } = makeDialog();
		const wrapper = mount(Comp, { attachTo: document.body });
		const opener = document.getElementById('opener') as HTMLElement;
		opener.focus();

		open.value = true;
		await nextTick();
		await nextTick();
		expect(document.activeElement?.id).toBe('first');

		(document.getElementById('last') as HTMLElement).focus();
		key('Tab');
		expect(document.activeElement?.id).toBe('first');
		key('Tab', { shiftKey: true });
		expect(document.activeElement?.id).toBe('last');

		opener.focus();
		key('Tab');
		expect(document.activeElement?.id).toBe('first');

		open.value = false;
		await nextTick();
		expect(document.activeElement).toBe(opener);
		wrapper.unmount();
	});

	it('calls onEscape on Esc only while open', async () => {
		const onEscape = vi.fn();
		const { open, Comp } = makeDialog(onEscape);
		const wrapper = mount(Comp, { attachTo: document.body });
		key('Escape');
		expect(onEscape).not.toHaveBeenCalled();

		open.value = true;
		await nextTick();
		key('Escape');
		expect(onEscape).toHaveBeenCalledTimes(1);
		wrapper.unmount();
	});

	it('does not close on Esc without handler, and only the topmost dialog reacts', async () => {
		const outer = vi.fn();
		const inner = vi.fn();
		const a = makeDialog(outer);
		const b = makeDialog(inner);
		const wa = mount(a.Comp, { attachTo: document.body });
		const wb = mount(b.Comp, { attachTo: document.body });
		a.open.value = true;
		await nextTick();
		b.open.value = true;
		await nextTick();
		key('Escape');
		expect(inner).toHaveBeenCalledTimes(1);
		expect(outer).not.toHaveBeenCalled();

		b.open.value = false;
		await nextTick();
		key('Escape');
		expect(outer).toHaveBeenCalledTimes(1);

		const silent = makeDialog();
		const ws = mount(silent.Comp, { attachTo: document.body });
		silent.open.value = true;
		await nextTick();
		expect(() => key('Escape')).not.toThrow();
		wa.unmount();
		wb.unmount();
		ws.unmount();
	});
});
