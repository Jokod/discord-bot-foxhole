const { InteractionContextType } = require('discord.js');

describe('Commandes réservées aux serveurs', () => {
	it.each([
		['order', '../../interactions/slash/order/order.js'],
		['stockpile', '../../interactions/slash/stockpile/stockpile.js'],
		['notify', '../../interactions/slash/notification/notification.js'],
		['server', '../../interactions/slash/server/server.js'],
		['setup', '../../interactions/slash/server/setup.js'],
		['operation', '../../interactions/slash/operation/create.js'],
	])('/%s n\'est disponible que dans un serveur', (name, file) => {
		const { data } = require(file);
		expect(data.name).toBe(name);
		expect(data.contexts).toEqual([InteractionContextType.Guild]);
	});

	it('/order a un nom espagnol sans ambiguïté', () => {
		const { data } = require('../../interactions/slash/order/order.js');
		expect(data.name_localizations['es-ES']).toBe('pedido');
	});
});
