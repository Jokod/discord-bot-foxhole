const {
	STOCKPILE_MESSAGE_TYPE,
	stockpileListTitle,
	createStockpileListMatcher,
} = require('../../../interactions/embeds/stockpileList.js');
const { MessageFlags } = require('../../helpers/v2Payload.js');

const translations = { translate: (key) => key };
const client = { user: { id: 'bot' } };

describe('createStockpileListMatcher', () => {
	const title = stockpileListTitle(translations);
	const matcher = createStockpileListMatcher(client, translations);
	const v2Flags = { has: (flag) => flag === MessageFlags.IsComponentsV2 };

	it('expose le type de message suivi', () => {
		expect(STOCKPILE_MESSAGE_TYPE).toBe('stockpile_list');
		expect(title).toBe('🔑 STOCKPILE_LIST_CODES');
	});

	it('retrouve un embed legacy du bot', () => {
		const message = { author: { id: 'bot' }, embeds: [{ title }] };
		expect(matcher([message])).toBe(message);
	});

	it('retrouve un message Components V2 par son contenu', () => {
		const message = { author: { id: 'bot' }, embeds: [], flags: v2Flags, components: [{ content: title }] };
		expect(matcher([message])).toBe(message);
	});

	it('ignore un message V2 sans composants ou avec un autre titre', () => {
		expect(matcher([{ author: { id: 'bot' }, embeds: [], flags: v2Flags, components: null }])).toBeNull();
		expect(matcher([{ author: { id: 'bot' }, embeds: [], flags: v2Flags, components: [{ content: 'x' }] }])).toBeNull();
	});

	it('ignore les messages d\'un autre auteur ou sans titre correspondant', () => {
		expect(matcher([{ author: { id: 'other' }, embeds: [{ title }] }])).toBeNull();
		expect(matcher([{ author: { id: 'bot' }, embeds: [{ title: 'nope' }], flags: { has: () => false } }])).toBeNull();
		expect(matcher([])).toBeNull();
	});
});
