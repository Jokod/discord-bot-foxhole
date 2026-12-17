describe('Logs utility', () => {
	let logs;
	let mkdir;
	let appendFile;

	beforeEach(() => {
		jest.resetModules();
		const fs = require('fs');
		mkdir = jest.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
		appendFile = jest.spyOn(fs.promises, 'appendFile').mockResolvedValue(undefined);
		logs = require('../../utils/logs.js');
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	function createInteraction(overrides = {}) {
		return {
			guild: { id: 'guild-123', name: 'Test Guild' },
			user: { id: 'user-456', username: 'TestUser' },
			type: 2,
			message: { type: 1, content: 'test content' },
			...overrides,
		};
	}

	it('appends one JSON line to the guild log file', async () => {
		await expect(logs.writeInteractionLog(createInteraction())).resolves.toBe(true);

		expect(appendFile).toHaveBeenCalledTimes(1);
		const [file, line] = appendFile.mock.calls[0];
		expect(file).toMatch(/var[\\/]logs[\\/]guild-123\.log$/);
		expect(line.endsWith('\n')).toBe(true);
		expect(JSON.parse(line)).toMatchObject({
			guildId: 'guild-123',
			guildName: 'Test Guild',
			userId: 'user-456',
			username: 'TestUser',
			actionType: 2,
			message: { type: 1, content: 'test content' },
		});
	});

	it('writes empty message fields when the interaction has no message', async () => {
		await logs.writeInteractionLog(createInteraction({ message: undefined }));

		const entry = JSON.parse(appendFile.mock.calls[0][1]);
		expect(entry.message).toEqual({});
	});

	it('ignores interactions outside a guild', async () => {
		await expect(logs.writeInteractionLog(createInteraction({ guild: null }))).resolves.toBe(false);
		await expect(logs.writeInteractionLog(undefined)).resolves.toBe(false);

		expect(mkdir).not.toHaveBeenCalled();
		expect(appendFile).not.toHaveBeenCalled();
	});

	it('creates the directory once', async () => {
		await logs.writeInteractionLog(createInteraction());
		await logs.writeInteractionLog(createInteraction());

		expect(mkdir).toHaveBeenCalledTimes(1);
		expect(mkdir).toHaveBeenCalledWith(logs.LOG_DIRECTORY, { recursive: true });
		expect(appendFile).toHaveBeenCalledTimes(2);
	});

	it('retries the directory creation after a failure', async () => {
		mkdir.mockRejectedValueOnce(new Error('EACCES'));

		await expect(logs.writeInteractionLog(createInteraction())).rejects.toThrow('EACCES');
		await expect(logs.writeInteractionLog(createInteraction())).resolves.toBe(true);

		expect(mkdir).toHaveBeenCalledTimes(2);
	});
});
