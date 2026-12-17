import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/api/client';
import type { ContactsPayload } from '@/types';

export const useContactsStore = defineStore('contacts', () => {
	const data = ref<ContactsPayload | null>(null);
	const loading = ref(false);
	const error = ref<string | null>(null);
	const search = ref('');
	const view = ref<'guilds' | 'people'>('guilds');

	async function load(force = false) {
		if (data.value && !force) return;
		loading.value = true;
		error.value = null;
		try {
			data.value = await api<ContactsPayload>(`/api/contacts${force ? '?force=1' : ''}`);
		}
		catch (err) {
			error.value = err instanceof Error ? err.message : String(err);
		}
		finally {
			loading.value = false;
		}
	}

	return { data, loading, error, search, view, load };
});
