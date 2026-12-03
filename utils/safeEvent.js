/**
 * Wrap a Discord event handler so a rejected promise is logged instead of becoming an
 * unhandled rejection (which terminates the process on Node >= 15).
 * @param {{ name: string, execute: (...args: unknown[]) => unknown }} event
 * @param {import('discord.js').Client} client
 * @returns {(...args: unknown[]) => Promise<void>}
 */
function createEventListener(event, client) {
	return async (...args) => {
		try {
			await event.execute(...args, client);
		}
		catch (err) {
			console.error(`[Event] ${event.name} handler failed:`, err);
		}
	};
}

module.exports = { createEventListener };
