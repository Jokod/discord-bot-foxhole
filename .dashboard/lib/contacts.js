'use strict';

const mongoose = require('./db');
const { mapUser, discordFetch } = require('../../utils/discordRest');
const { withProxyAvatar } = require('./discordAvatar');
const { activityBucket } = require('./summary');

const contactsCache = { at: 0, data: null };
const CONTACTS_TTL_MS = 5 * 60 * 1000;
const DISCORD_CONCURRENCY = 5;

async function mapLimited(items, limit, mapper) {
	if (!items.length) return [];
	const results = new Array(items.length);
	let next = 0;
	async function worker() {
		while (true) {
			const i = next;
			next += 1;
			if (i >= items.length) return;
			results[i] = await mapper(items[i], i);
		}
	}
	const workers = Math.min(Math.max(1, limit), items.length);
	await Promise.all(Array.from({ length: workers }, () => worker()));
	return results;
}

function bumpCreator(map, guildId, userId, kind) {
	if (!userId || userId === '0') return;
	if (!map.has(guildId)) map.set(guildId, new Map());
	const users = map.get(guildId);
	if (!users.has(userId)) {
		users.set(userId, { user_id: userId, stockpiles: 0, operations: 0, boards: 0, lines: 0 });
	}
	users.get(userId)[kind] += 1;
}

function recencyMs(g) {
	if (!g.active && g.left_at) {
		const t = new Date(g.left_at).getTime();
		return Number.isFinite(t) ? t : 0;
	}
	if (g.last_command_at) {
		const t = new Date(g.last_command_at).getTime();
		return Number.isFinite(t) ? t : 0;
	}
	return 0;
}

let inflight = null;

/** Cached loader; concurrent callers share one Discord sweep. */
async function loadContacts({ force = false } = {}) {
	if (!force && contactsCache.data && (Date.now() - contactsCache.at) < CONTACTS_TTL_MS) {
		return contactsCache.data;
	}
	if (inflight) return inflight;
	inflight = computeContacts().finally(() => {
		inflight = null;
	});
	return inflight;
}

async function computeContacts() {
	const db = mongoose.connection.db;
	const [allStats, servers, stockpiles, operations, orderboards, orderlines] = await Promise.all([
		db.collection('stats').find({}).project({
			guild_id: 1, name: 1, member_count: 1, joined_at: 1, left_at: 1,
			command_count: 1, last_command_at: 1, owner_id: 1,
		}).toArray(),
		db.collection('servers').find({}).project({ guild_id: 1, lang: 1 }).toArray(),
		db.collection('stockpiles').find({
			owner_id: { $exists: true, $nin: [null, '', '0'] },
			deleted: { $ne: true },
		}).project({ server_id: 1, owner_id: 1 }).toArray(),
		db.collection('operations').find({
			owner_id: { $exists: true, $nin: [null, '', '0'] },
		}).project({ guild_id: 1, owner_id: 1 }).toArray(),
		db.collection('orderboards').find({
			owner_id: { $exists: true, $nin: [null, '', '0'] },
		}).project({ guild_id: 1, owner_id: 1 }).toArray(),
		db.collection('orderlines').find({
			owner_id: { $exists: true, $nin: [null, '', '0'] },
		}).project({ guild_id: 1, owner_id: 1 }).toArray(),
	]);

	const serverByGuild = new Map(servers.map((s) => [s.guild_id, s]));
	const now = Date.now();
	const creatorsByGuild = new Map();
	for (const s of stockpiles) bumpCreator(creatorsByGuild, s.server_id, s.owner_id, 'stockpiles');
	for (const o of operations) bumpCreator(creatorsByGuild, o.guild_id, o.owner_id, 'operations');
	for (const b of orderboards) bumpCreator(creatorsByGuild, b.guild_id, b.owner_id, 'boards');
	for (const l of orderlines) bumpCreator(creatorsByGuild, l.guild_id, l.owner_id, 'lines');

	const token = process.env.TOKEN;
	const userCache = new Map();
	const warnings = [];

	async function resolveUser(id) {
		if (!id || id === '0') return null;
		if (userCache.has(id)) return userCache.get(id);
		if (!token) {
			const fallback = withProxyAvatar({ user_id: id, username: null, display_name: id, avatar_url: null, profile_url: `https://discord.com/users/${id}` });
			userCache.set(id, fallback);
			return fallback;
		}
		const res = await discordFetch(`/users/${id}`);
		const mapped = res.ok ? withProxyAvatar(mapUser(res.data)) : withProxyAvatar({
			user_id: id,
			username: null,
			display_name: id,
			avatar_url: null,
			profile_url: `https://discord.com/users/${id}`,
		});
		if (!res.ok && res.status && res.status !== 404) {
			warnings.push(`user ${id}: HTTP ${res.status}`);
		}
		userCache.set(id, mapped);
		return mapped;
	}

	const guildsOut = [];
	const ownerBackfill = [];
	const built = await mapLimited(allStats, DISCORD_CONCURRENCY, async (g) => {
		const active = !g.left_at;
		let ownerId = g.owner_id || null;
		let owner = null;
		const discord = { guild_ok: false, error: null };

		if (token && active) {
			const guildRes = await discordFetch(`/guilds/${g.guild_id}`);
			if (guildRes.ok) {
				discord.guild_ok = true;
				const fresh = guildRes.data.owner_id || null;
				if (fresh && fresh !== ownerId) {
					ownerId = fresh;
					ownerBackfill.push({ guild_id: g.guild_id, owner_id: fresh });
				}
				else if (fresh) {
					ownerId = fresh;
				}
			}
			else {
				discord.error = `guild HTTP ${guildRes.status}`;
			}
		}

		if (ownerId) owner = await resolveUser(ownerId);

		const creatorsRaw = [...(creatorsByGuild.get(g.guild_id)?.values() || [])]
			.sort((a, b) => (b.stockpiles + b.operations + b.boards + b.lines) - (a.stockpiles + a.operations + a.boards + a.lines));
		const creators = [];
		for (const c of creatorsRaw) {
			const user = await resolveUser(c.user_id);
			creators.push({ ...user, ...c });
		}

		const setup = serverByGuild.get(g.guild_id);
		return {
			guild_id: g.guild_id,
			name: g.name || g.guild_id,
			active,
			member_count: g.member_count || 0,
			joined_at: g.joined_at || null,
			left_at: g.left_at || null,
			command_count: g.command_count || 0,
			last_command_at: g.last_command_at || null,
			lang: setup?.lang || null,
			activity: activityBucket(g.last_command_at, now),
			owner_id: ownerId,
			owner,
			creators,
			discord,
		};
	});
	guildsOut.push(...built);

	if (ownerBackfill.length) {
		// Best effort: a failed backfill must not break the whole contacts response.
		try {
			await Promise.all(ownerBackfill.map((row) =>
				db.collection('stats').updateOne(
					{ guild_id: row.guild_id },
					{ $set: { owner_id: row.owner_id } },
				),
			));
		}
		catch (err) {
			console.error('[dashboard] contacts owner backfill failed', err.message);
		}
	}

	guildsOut.sort((a, b) => {
		const activeDiff = Number(b.active) - Number(a.active);
		if (activeDiff) return activeDiff;
		return recencyMs(b) - recencyMs(a);
	});

	const peopleMap = new Map();
	for (const g of guildsOut) {
		const add = (user, role) => {
			if (!user?.user_id) return;
			if (!peopleMap.has(user.user_id)) {
				peopleMap.set(user.user_id, {
					...user,
					roles: new Set(),
					guilds: [],
					last_active_at: 0,
				});
			}
			const p = peopleMap.get(user.user_id);
			p.roles.add(role);
			p.guilds.push({
				guild_id: g.guild_id,
				name: g.name,
				active: g.active,
				role,
				stockpiles: user.stockpiles || 0,
				operations: user.operations || 0,
				boards: user.boards || 0,
				lines: user.lines || 0,
			});
			const ts = recencyMs(g);
			if (ts > (p.last_active_at || 0)) p.last_active_at = ts;
		};
		add(g.owner, 'owner');
		for (const c of g.creators) add(c, 'creator');
	}

	const people = [...peopleMap.values()]
		.map((p) => ({
			...p,
			roles: [...p.roles],
			guild_count: new Set(p.guilds.map((x) => x.guild_id)).size,
		}))
		.sort((a, b) => (b.last_active_at || 0) - (a.last_active_at || 0)
			|| String(a.display_name || a.username || '').localeCompare(String(b.display_name || b.username || '')));

	const activeCount = guildsOut.filter((g) => g.active).length;
	const data = {
		generated_at: new Date().toISOString(),
		discord_token: Boolean(token),
		warnings: warnings.slice(0, 20),
		kpis: {
			guilds: guildsOut.length,
			active_guilds: activeCount,
			left_guilds: guildsOut.length - activeCount,
			with_owner: guildsOut.filter((g) => g.owner).length,
			unique_people: people.length,
		},
		guilds: guildsOut,
		people,
	};

	contactsCache.at = Date.now();
	contactsCache.data = data;
	return data;
}

function resetContactsCacheForTests() {
	contactsCache.at = 0;
	contactsCache.data = null;
	inflight = null;
}

module.exports = {
	loadContacts,
	bumpCreator,
	recencyMs,
	resetContactsCacheForTests,
	mapLimited,
	CONTACTS_TTL_MS,
	DISCORD_CONCURRENCY,
};
