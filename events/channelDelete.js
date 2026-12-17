const { Events } = require('discord.js');
const { deleteBoardsByChannel } = require('../services/order/index.js');
const { cleanupDeletedChannelData } = require('../utils/guildCleanup.js');
const { adminT } = require('../utils/adminI18n.js');

module.exports = {
	name: Events.ChannelDelete,

	/**
	 * @description Cleans the data bound to a deleted channel: order boards (and their lines, log
	 * threads, tracked messages), notification subscriptions and remaining tracked messages.
	 * Discord already dropped the messages themselves.
	 * @param {import('discord.js').GuildChannel} channel The deleted channel.
	 * @param {import('../typings').Client} client Main Application Client.
	 */
	async execute(channel, client) {
		if (!channel?.guildId) return;

		const guildName = channel.guild?.name ?? channel.guildId;
		try {
			const boards = await deleteBoardsByChannel(channel.guildId, channel.id, client);
			const { notifications, trackedMessages } = await cleanupDeletedChannelData(channel.guildId, channel.id);

			if (boards.length + notifications + trackedMessages > 0) {
				console.log(adminT('LOG_CHANNEL_CLEANUP', {
					guild: guildName,
					channel: channel.id,
					boards: boards.length,
					notifications,
					trackedMessages,
				}));
			}
		}
		catch (err) {
			console.error(adminT('LOG_CHANNEL_CLEANUP_FAILED', {
				channel: channel.id,
				guild: guildName,
				guildId: channel.guildId,
			}), err.message);
		}
	},
};
