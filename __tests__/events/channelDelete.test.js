'use strict';

jest.mock('../../services/order/index.js', () => ({
	deleteBoardsByChannel: jest.fn(),
}));
jest.mock('../../utils/guildCleanup.js', () => ({
	cleanupDeletedChannelData: jest.fn(),
}));

const { deleteBoardsByChannel } = require('../../services/order/index.js');
const { cleanupDeletedChannelData } = require('../../utils/guildCleanup.js');
const channelDelete = require('../../events/channelDelete.js');

describe('channelDelete event', () => {
	const client = {};

	beforeEach(() => {
		jest.clearAllMocks();
		deleteBoardsByChannel.mockResolvedValue([]);
		cleanupDeletedChannelData.mockResolvedValue({ notifications: 0, trackedMessages: 0 });
		jest.spyOn(console, 'log').mockImplementation(() => undefined);
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => jest.restoreAllMocks());

	it('cleans boards and channel data, then logs a summary', async () => {
		deleteBoardsByChannel.mockResolvedValue([{ _id: 'b1' }, { _id: 'b2' }]);
		cleanupDeletedChannelData.mockResolvedValue({ notifications: 1, trackedMessages: 3 });

		await channelDelete.execute({ id: 'c1', guildId: 'g1', guild: { name: 'Guild' } }, client);

		expect(deleteBoardsByChannel).toHaveBeenCalledWith('g1', 'c1', client);
		expect(cleanupDeletedChannelData).toHaveBeenCalledWith('g1', 'c1');
		expect(console.log).toHaveBeenCalledWith(
			'[Cleanup] Guild reason=channel_delete channel=c1 — orderBoards=2, notifications=1, trackedMessages=3.',
		);
	});

	it('stays silent when nothing was bound to the channel', async () => {
		await channelDelete.execute({ id: 'c1', guildId: 'g1' }, client);

		expect(console.log).not.toHaveBeenCalled();
	});

	it('falls back to the guild id when the guild name is unknown', async () => {
		cleanupDeletedChannelData.mockResolvedValue({ notifications: 1, trackedMessages: 0 });

		await channelDelete.execute({ id: 'c1', guildId: 'g1' }, client);

		expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[Cleanup] g1 reason=channel_delete'));
	});

	it('ignores channels outside a guild (DM)', async () => {
		await channelDelete.execute({ id: 'dm1' }, client);
		await channelDelete.execute(null, client);

		expect(deleteBoardsByChannel).not.toHaveBeenCalled();
		expect(cleanupDeletedChannelData).not.toHaveBeenCalled();
	});

	it('does not throw when cleanup fails', async () => {
		deleteBoardsByChannel.mockRejectedValue(new Error('db down'));

		await expect(channelDelete.execute({ id: 'c1', guildId: 'g1' }, client)).resolves.toBeUndefined();
		expect(console.error).toHaveBeenCalledWith(expect.stringContaining('deleted channel c1'), 'db down');
		expect(cleanupDeletedChannelData).not.toHaveBeenCalled();
	});
});
