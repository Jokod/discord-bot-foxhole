const { createEventListener } = require('../../utils/safeEvent.js');

describe('createEventListener', () => {
	it('passes the event arguments followed by the client', async () => {
		const execute = jest.fn().mockResolvedValue(undefined);
		const client = { id: 'client' };

		await createEventListener({ name: 'x', execute }, client)('a', 'b');

		expect(execute).toHaveBeenCalledWith('a', 'b', client);
	});

	it('logs a rejected handler instead of propagating it', async () => {
		const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const boom = new Error('boom');
		const listener = createEventListener({ name: 'guildCreate', execute: jest.fn().mockRejectedValue(boom) }, {});

		await expect(listener()).resolves.toBeUndefined();

		expect(err).toHaveBeenCalledWith('[Event] guildCreate handler failed:', boom);
		err.mockRestore();
	});

	it('logs a synchronous throw', async () => {
		const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const listener = createEventListener({ name: 'ready', execute: () => { throw new Error('sync'); } }, {});

		await expect(listener()).resolves.toBeUndefined();

		expect(err).toHaveBeenCalled();
		err.mockRestore();
	});
});
