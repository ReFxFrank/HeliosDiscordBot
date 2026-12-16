-- refx_whitelist: gate connections behind Discord roles, checked by ReFx Assistant.
--
-- On playerConnecting we defer, read the player's discord: identifier and ask
-- the bot's whitelist API (GET <url>/whitelist/<discordId>, Bearer key). The bot
-- answers from its member cache, so the bot token never lives on this server.
-- Which roles count is set on the dashboard's FiveM City page.
--
-- server.cfg (use `set`, never `setr`, so the key is not sent to clients):
--   set refx_whitelist_url "https://bot-api.refx.gg"
--   set refx_whitelist_key "same value as FIVEM_API_KEY in the bot's .env"
--   set refx_whitelist_failopen "false"     # let players in if the bot is unreachable
--   set refx_whitelist_recheck_minutes "5"  # drop players who lose the role (0 = off)
--   ensure refx_whitelist
--
-- The URL must be https:// (the key also authorises job-role writes, so it must
-- never cross the internet in plain text). Plain http:// is only accepted for
-- localhost / 127.0.0.1, e.g. a bot on the same machine.
--
-- Fails CLOSED when misconfigured: if the URL or key is missing, or the URL
-- isn't https, every new connection is refused with a "whitelist is
-- misconfigured" message (players already in the city are left alone). To
-- run the city without the whitelist on purpose, remove `ensure refx_whitelist`
-- or set:
--   set refx_whitelist_disabled "true"

local URL = GetConvar('refx_whitelist_url', ''):gsub('^%s+', ''):gsub('%s+$', '')
local KEY = GetConvar('refx_whitelist_key', ''):gsub('^%s+', ''):gsub('%s+$', '')
local DISABLED = GetConvar('refx_whitelist_disabled', 'false') == 'true'
local FAIL_OPEN = GetConvar('refx_whitelist_failopen', 'false') == 'true'
local RECHECK_MINUTES = tonumber(GetConvar('refx_whitelist_recheck_minutes', '5')) or 0
local TIMEOUT_MS = 8000

local NO_DISCORD = 'ReFx Roleplay needs your Discord account. Open the Discord desktop app, '
	.. 'restart FiveM and connect again.'
local UNREACHABLE = 'We could not check your whitelist right now. Please try again in a minute.'
local MISCONFIGURED = 'The ReFx whitelist is misconfigured, so we can’t let anyone in right now. '
	.. 'Staff have been told. Please try again later.'

-- Only explicit per-player verdicts from the bot ever drop someone who is
-- already online. Anything else (a new or unknown reason) leaves them be.
local DROP_REASONS = { not_member = true, missing_role = true }

local function log(message, ...)
	print(('^5[refx_whitelist]^7 ' .. message):format(...))
end

-- Why the convars can't be used, or nil when they're fine.
local function configProblem()
	if URL == '' or KEY == '' then
		return 'refx_whitelist_url / refx_whitelist_key are not set'
	end
	local lower = URL:lower()
	if lower:sub(1, 8) == 'https://' then
		return nil
	end
	local localHost = lower:match('^http://([^/:]+)')
	if localHost == 'localhost' or localHost == '127.0.0.1' then
		return nil
	end
	return 'refx_whitelist_url must start with https:// (plain http is only allowed for localhost)'
end

local function discordId(source)
	for _, identifier in ipairs(GetPlayerIdentifiers(source)) do
		if identifier:sub(1, 8) == 'discord:' then
			return identifier:sub(9)
		end
	end
	return nil
end

-- Calls back with (ok, body). ok is false when the bot can't be reached or
-- answers with something we can't read. The bot answers 503 when it can't give
-- a clear answer (Discord down, city guild missing), which lands here too.
local function ask(id, cb)
	local done = false
	PerformHttpRequest(('%s/whitelist/%s'):format(URL:gsub('/+$', ''), id), function(status, body)
		if done then return end
		done = true
		if status ~= 200 or not body then
			return cb(false, ('HTTP %s'):format(tostring(status)))
		end
		local okDecode, data = pcall(json.decode, body)
		if not okDecode or type(data) ~= 'table' then
			return cb(false, 'bad response')
		end
		cb(true, data)
	end, 'GET', '', { ['Authorization'] = 'Bearer ' .. KEY, ['Accept'] = 'application/json' })
	-- PerformHttpRequest has no timeout of its own.
	SetTimeout(TIMEOUT_MS, function()
		if done then return end
		done = true
		cb(false, 'timeout')
	end)
end

if DISABLED then
	log('^3refx_whitelist_disabled is true: the whitelist is OFF on purpose.^7')
	return
end

local problem = configProblem()
if problem then
	-- Fail closed: a dropped or mistyped convar must not silently open the city.
	log('^1%s. Refusing every new connection until this is fixed.^7', problem)
	AddEventHandler('playerConnecting', function(name, _, deferrals)
		deferrals.defer()
		Wait(0)
		log('%s refused: whitelist misconfigured', name)
		deferrals.done(MISCONFIGURED)
	end)
	return
end

AddEventHandler('playerConnecting', function(name, _, deferrals)
	local src = source
	deferrals.defer()
	Wait(0)
	deferrals.update('Checking your ReFx whitelist...')

	local id = discordId(src)
	if not id then
		log('%s refused: no Discord identifier', name)
		return deferrals.done(NO_DISCORD)
	end

	ask(id, function(ok, data)
		if not ok then
			log('lookup for %s (%s) failed: %s', name, id, tostring(data))
			if FAIL_OPEN then return deferrals.done() end
			return deferrals.done(UNREACHABLE)
		end
		if data.allowed then
			return deferrals.done()
		end
		log('%s (%s) refused: %s', name, id, tostring(data.reason))
		deferrals.done(data.message or 'You are not whitelisted for ReFx Roleplay.')
	end)
end)

-- Periodically re-check everyone online so losing the role (or leaving the
-- Discord) takes effect without waiting for a reconnect. Never drops anyone
-- when the bot is unreachable or can't give a clear answer.
if RECHECK_MINUTES > 0 then
	CreateThread(function()
		while true do
			Wait(RECHECK_MINUTES * 60000)
			for _, player in ipairs(GetPlayers()) do
				local src = tonumber(player)
				local id = discordId(src)
				if id then
					ask(id, function(ok, data)
						if ok and not data.allowed and DROP_REASONS[data.reason] then
							log('dropping %s (%s): %s', GetPlayerName(src) or '?', id, tostring(data.reason))
							DropPlayer(src, data.message or 'You are no longer whitelisted for ReFx Roleplay.')
						end
					end)
					Wait(250)
				end
			end
		end
	end)
end

log('whitelist on, asking %s (fail %s)', URL, FAIL_OPEN and 'open' or 'closed')
