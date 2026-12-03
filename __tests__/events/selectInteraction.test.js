const mockTranslate = jest.fn((key) => key);
const mockDefaultSelectError = jest.fn().mockResolvedValue(undefined);
const mockServerFindOne = jest.fn();

jest.mock('../../utils/translations.js', () => jest.fn().mockImplementation(() => ({ translate: mockTranslate })));
jest.mock('../../messages/defaultSelectError', () => ({ execute: mockDefaultSelectError }));
jest.mock('../../data/models.js', () => ({ Server: { findOne: (...args) => mockServerFindOne(...args) } }));

const { v2Text } = require('../../utils/componentsV2.js');

describe('selectInteraction event', () => {
	let selectInteraction;

	beforeEach(() => {
		jest.clearAllMocks();
		mockServerFindOne.mockResolvedValue({ guild_id: 'guild-123' });
		selectInteraction = require('../../events/selectInteraction.js');
	});

	function createInteraction(overrides = {}) {
		return {
			client: { selectCommands: new Map() },
			guild: { id: 'guild-123' },
			customId: 'select_material',
			isStringSelectMenu: () => true,
			reply: jest.fn().mockResolvedValue(undefined),
			...overrides,
		};
	}

	it('ne fait rien si pas un string select menu', async () => {
		const interaction = createInteraction({ isStringSelectMenu: () => false });
		await selectInteraction.execute(interaction);
		expect(mockDefaultSelectError).not.toHaveBeenCalled();
	});

	it('ne fait rien si pas de guild', async () => {
		const interaction = createInteraction({ guild: null });
		await selectInteraction.execute(interaction);
		expect(mockDefaultSelectError).not.toHaveBeenCalled();
	});

	it('appelle defaultSelectError si commande inconnue', async () => {
		const interaction = createInteraction();
		await selectInteraction.execute(interaction);
		expect(mockDefaultSelectError).toHaveBeenCalledWith(interaction);
	});

	it('résout customId avec préfixe', async () => {
		const mockExecute = jest.fn().mockResolvedValue(undefined);
		const interaction = createInteraction({ customId: 'select_material-123' });
		interaction.client.selectCommands.set('select_material', { execute: mockExecute, init: false });

		await selectInteraction.execute(interaction);

		expect(mockExecute).toHaveBeenCalledWith(interaction);
	});

	it('répond SERVER_IS_NOT_INIT si init et pas serveur', async () => {
		mockServerFindOne.mockResolvedValue(null);
		const mockExecute = jest.fn();
		const interaction = createInteraction();
		interaction.client.selectCommands.set('select_material', { execute: mockExecute, init: true });

		await selectInteraction.execute(interaction);

		expect(interaction.reply).toHaveBeenCalledWith(v2Text('SERVER_IS_NOT_INIT', { ephemeral: true }));
	});

	it('exécute la commande et répond COMMAND_EXECUTE_ERROR si erreur', async () => {
		const mockExecute = jest.fn().mockRejectedValue(new Error('Boom'));
		const interaction = createInteraction();
		interaction.client.selectCommands.set('select_material', { execute: mockExecute, init: false });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await selectInteraction.execute(interaction);

		expect(interaction.reply).toHaveBeenCalledWith(v2Text('COMMAND_EXECUTE_ERROR', { ephemeral: true }));
		consoleSpy.mockRestore();
	});

	it('répond COMMAND_EXECUTE_ERROR si la lecture du serveur échoue', async () => {
		mockServerFindOne.mockRejectedValue(new Error('mongo down'));
		const mockExecute = jest.fn();
		const interaction = createInteraction();
		interaction.client.selectCommands.set('select_material', { execute: mockExecute, init: true });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await selectInteraction.execute(interaction);

		expect(mockExecute).not.toHaveBeenCalled();
		expect(interaction.reply).toHaveBeenCalledWith(v2Text('COMMAND_EXECUTE_ERROR', { ephemeral: true }));
		consoleSpy.mockRestore();
	});

	it('editReply COMMAND_EXECUTE_ERROR si deferred sans reply', async () => {
		const mockExecute = jest.fn().mockRejectedValue(new Error('Boom'));
		const editReply = jest.fn().mockResolvedValue(undefined);
		const interaction = createInteraction({ replied: false, deferred: true, editReply, followUp: jest.fn() });
		interaction.client.selectCommands.set('select_material', { execute: mockExecute, init: false });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await selectInteraction.execute(interaction);

		expect(editReply).toHaveBeenCalledWith(v2Text('COMMAND_EXECUTE_ERROR'));
		consoleSpy.mockRestore();
	});

	it('log si l\'envoi d\'erreur select échoue aussi', async () => {
		const mockExecute = jest.fn().mockRejectedValue(new Error('Boom'));
		const interaction = createInteraction({
			reply: jest.fn().mockRejectedValue(new Error('Reply failed')),
		});
		interaction.client.selectCommands.set('select_material', { execute: mockExecute, init: false });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await selectInteraction.execute(interaction);

		expect(consoleSpy).toHaveBeenCalledWith(
			'Failed to send error message to interaction:',
			expect.any(Error),
		);
		consoleSpy.mockRestore();
	});
});
