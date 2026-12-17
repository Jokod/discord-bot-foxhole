class MemoryStorage implements Storage {
	private store = new Map<string, string>();

	get length(): number {
		return this.store.size;
	}

	clear(): void {
		this.store.clear();
	}

	getItem(key: string): string | null {
		return this.store.has(key) ? (this.store.get(key) as string) : null;
	}

	key(index: number): string | null {
		return Array.from(this.store.keys())[index] ?? null;
	}

	removeItem(key: string): void {
		this.store.delete(key);
	}

	setItem(key: string, value: string): void {
		this.store.set(key, String(value));
	}
}

function ensureStorage(name: 'localStorage' | 'sessionStorage'): void {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
	const value = descriptor && 'value' in descriptor ? (descriptor.value as Storage | undefined) : undefined;
	if (value && typeof value.getItem === 'function') return;
	Object.defineProperty(globalThis, name, {
		value: new MemoryStorage(),
		configurable: true,
		writable: true,
	});
}

ensureStorage('localStorage');
ensureStorage('sessionStorage');
