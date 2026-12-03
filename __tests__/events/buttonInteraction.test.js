const mockTranslate = jest.fn((key) => key);
const mockDefaultButtonError = jest.fn().mockResolvedValue(undefined);

jest.mock('../../utils/translations.js', () => jest.fn().mockImplementation(() => ({ translate: mockTranslate })));
jest.mock('../../messages/defaultButtonError', () => ({ execute: mockDefaultButtonError }));

const mockServerFindOne = jest.fn();
jest.mock('../../data/models.js', () => ({
	Server: { findOne: (...args) => mockServerFindOne(...args) },
}));

const { v2Text } = require('../../utils/componentsV2.js');

describe('buttonInteraction event', () => {
	let buttonInteraction;

	beforeEach(() => {
		jest.clearAllMocks();
		mockServerFindOne.mockResolvedValue({ guild_id: 'guild-123' });
		buttonInteraction = require('../../events/buttonInteraction.js');
	});

	function createInteraction(overrides = {}) {
		return {
			client: { buttonCommands: new Map() },
			guild: { id: 'guild-123' },
			customId: 'test_button',
			isButton: () => true,
			reply: jest.fn().mockResolvedValue(undefined),
			...overrides,
		};
	}

	it('ne fait rien si l\'interaction n\'est pas un bouton', async () => {
		const interaction = createInteraction({ isButton: () => false });
		await buttonInteraction.execute(interaction);
		expect(mockDefaultButtonError).not.toHaveBeenCalled();
		expect(interaction.reply).not.toHaveBeenCalled();
	});

	it('ne fait rien si pas de guild', async () => {
		const interaction = createInteraction({ guild: null });
		await buttonInteraction.execute(interaction);
		expect(mockDefaultButtonError).not.toHaveBeenCalled();
	});

	it('appelle defaultButtonError si la commande est inconnue', async () => {
		const interaction = createInteraction();
		await buttonInteraction.execute(interaction);
		expect(mockDefaultButtonError).toHaveBeenCalledWith(interaction);
	});

	it('résout le customId avec préfixe (ex: stockpile_reset-1)', async () => {
		const mockExecute = jest.fn().mockResolvedValue(undefined);
		const interaction = createInteraction({ customId: 'stockpile_reset-1' });
		interaction.client.buttonCommands.set('stockpile_reset', { execute: mockExecute, init: false });

		await buttonInteraction.execute(interaction);

		expect(mockExecute).toHaveBeenCalledWith(interaction);
		expect(mockDefaultButtonError).not.toHaveBeenCalled();
	});

	it('répond SERVER_IS_NOT_INIT si command.init et serveur absent', async () => {
		mockServerFindOne.mockResolvedValue(null);
		const mockExecute = jest.fn();
		const interaction = createInteraction();
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: true });

		await buttonInteraction.execute(interaction);

		expect(mockExecute).not.toHaveBeenCalled();
		expect(interaction.reply).toHaveBeenCalledWith(v2Text('SERVER_IS_NOT_INIT', { ephemeral: true }));
	});

	it('exécute la commande si serveur présent et command non init', async () => {
		const mockExecute = jest.fn().mockResolvedValue(undefined);
		const interaction = createInteraction();
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: false });

		await buttonInteraction.execute(interaction);

		expect(mockExecute).toHaveBeenCalledWith(interaction);
		expect(interaction.reply).not.toHaveBeenCalled();
	});

	it('exécute la commande si command.init et serveur présent', async () => {
		const mockExecute = jest.fn().mockResolvedValue(undefined);
		const interaction = createInteraction();
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: true });

		await buttonInteraction.execute(interaction);

		expect(mockExecute).toHaveBeenCalledWith(interaction);
	});

	it('répond COMMAND_EXECUTE_ERROR si la commande lève une erreur', async () => {
		const mockExecute = jest.fn().mockRejectedValue(new Error('Boom'));
		const interaction = createInteraction();
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: false });

		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await buttonInteraction.execute(interaction);

		expect(interaction.reply).toHaveBeenCalledWith(v2Text('COMMAND_EXECUTE_ERROR', { ephemeral: true }));
		expect(consoleSpy).toHaveBeenCalled();

		consoleSpy.mockRestore();
	});

	it('répond COMMAND_EXECUTE_ERROR si la lecture du serveur échoue', async () => {
		mockServerFindOne.mockRejectedValue(new Error('mongo down'));
		const mockExecute = jest.fn();
		const interaction = createInteraction();
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: true });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await buttonInteraction.execute(interaction);

		expect(mockExecute).not.toHaveBeenCalled();
		expect(interaction.reply).toHaveBeenCalledWith(v2Text('COMMAND_EXECUTE_ERROR', { ephemeral: true }));
		consoleSpy.mockRestore();
	});

	it('followUp COMMAND_EXECUTE_ERROR si déjà replied/deferred', async () => {
		const mockExecute = jest.fn().mockRejectedValue(new Error('Boom'));
		const followUp = jest.fn().mockResolvedValue(undefined);
		const interaction = createInteraction({ replied: true, deferred: false, followUp });
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: false });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await buttonInteraction.execute(interaction);

		expect(followUp).toHaveBeenCalledWith(v2Text('COMMAND_EXECUTE_ERROR', { ephemeral: true }));
		consoleSpy.mockRestore();
	});

	it('log si l\'envoi d\'erreur bouton échoue aussi', async () => {
		const mockExecute = jest.fn().mockRejectedValue(new Error('Boom'));
		const interaction = createInteraction({
			reply: jest.fn().mockRejectedValue(new Error('Reply failed')),
		});
		interaction.client.buttonCommands.set('test_button', { execute: mockExecute, init: false });
		const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

		await buttonInteraction.execute(interaction);

		expect(consoleSpy).toHaveBeenCalledWith(
			'Failed to send error message to interaction:',
			expect.any(Error),
		);
		consoleSpy.mockRestore();
	});
});
