const mockWriteInteractionLog = jest.fn();
jest.mock('../../utils/logs.js', () => ({
	writeInteractionLog: (...args) => mockWriteInteractionLog(...args),
}));

describe('getInteraction event', () => {
	let getInteraction;

	beforeEach(() => {
		jest.clearAllMocks();
		mockWriteInteractionLog.mockResolvedValue(true);
		getInteraction = require('../../events/getInteraction.js');
	});

	it('writes the interaction log', async () => {
		const interaction = { isAutocomplete: () => false, guild: { id: 'g1' } };

		await getInteraction.execute(interaction);

		expect(mockWriteInteractionLog).toHaveBeenCalledWith(interaction);
	});

	it('does not log autocomplete keystrokes', async () => {
		await getInteraction.execute({ isAutocomplete: () => true });

		expect(mockWriteInteractionLog).not.toHaveBeenCalled();
	});

	it('logs a write failure instead of throwing', async () => {
		const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		mockWriteInteractionLog.mockRejectedValueOnce(new Error('disk full'));

		await expect(getInteraction.execute({ guild: { id: 'g1' } })).resolves.toBeUndefined();

		expect(err).toHaveBeenCalledWith('[Logs] Failed to write interaction log:', 'disk full');
		err.mockRestore();
	});
});
