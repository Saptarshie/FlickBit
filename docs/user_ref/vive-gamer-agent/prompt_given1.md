GAME: CRIMSON COURT (working title: "Be My Slave")

You are a senior game developer. Build a complete, polished, top-down 2D stealth/strategy game as ONE self-contained HTML file (vanilla JS + Canvas, no external assets, no libraries). Landscape or portrait, touch-first with full keyboard/mouse fallback. Playable within 2 seconds of load, no menus, and teach by doing (max 5 words of on-screen instruction at a time). 60fps with 100+ NPCs. Use a seeded RNG, so the same seed gives the same palace and population, and show the seed on the end screen. Procedural WebAudio only, and every audio cue needs a visual twin so the game works fully muted.

======================================== 0. TONE AND CONTENT RATING (MATURE, 18+)
========================================
Gothic, sensual, darkly funny, and bloody. This is an adult game.

- On first load show a one-tap "18+ / Mature content" confirmation. Store it in memory only (no localStorage). Put CONFIG.mature = true behind it. If the player declines, run a softened mode (no gore, fade-to-black instead of suggestive scenes).
- GORE IS ALLOWED. Fights and feedings are visceral: arterial spray arcs, blood spatter on floors and walls, blood pools that spread under bodies, torn clothing, visible bite wounds on necks, drained pale corpses. Keep it stylized to the game's gothic painterly look, not photoreal. Add CONFIG.goreLevel (0-3) so it can be dialed.
- SENSUAL CONTENT IS ALLOWED: seduction, lingering gazes, kissing, bite-as-intimacy, swooning, loosened collars and corsets, sheer curtains, suggestive silhouettes, flirtatious dialogue, thralls draping themselves on the master. Imply, don't show.
- HARD LIMITS: no nudity, no explicit sex acts, no genitals. Intimate scenes cut to silhouettes behind curtains, a swelling music cue, or a fade to black.
- CHILDREN ARE FIREWALLED FROM ALL OF THIS. Children never appear in or near any seduction, intimate or bedchamber scene (they are removed from that room first), never see anything sensual, and are never the target of gore, violence, biting or conversion. They cannot be damaged at all. Enforce it in code: children are excluded from every combat, bite, seduce and intimate code path, not just hidden visually.

========================================

1. # PREMISE
   You are a vampire attending a night-long gathering inside a grand palace. Nobody knows what you are. Move through the crowd, charm and feed in secret, and turn the palace into your kingdom. Kill a man and he dies. Bite or seduce a woman and she becomes your devoted thrall, who loves you, pleases you, and kills for you. Conquer every room before someone exposes you.

======================================== 2. THE PALACE (the map)
========================================

- Tile grid, 32px tiles. Total map about 90x70 tiles, made of about 20 rooms of varied size (minimum 12x9 tiles). The camera follows the player. A minimap shows explored rooms.
- Include these rooms: Great Hall (the biggest, with pillars, a chandelier and a grand carpet), Ballroom, Dining Hall, Kitchen, Library, Chapel, Armory, Guard Barracks, Servants' Quarters, 4 Bedchambers (with canopy beds and drawable curtains), Bathing Chamber (a basin where you can wash blood off), Wine Cellar, Treasury, moonlit Courtyard Garden, and the Crypt (your coffin and home base).
- Rooms connect through 3-tile-wide doorways (open archways or double doors that swing open when someone passes). Connect at least 70% of adjacent room pairs, so there are many loops and no dead-end maze. That gives chasers ways to corner you and gives you ways to flee. Add one secret passage (Library to Crypt) that only the vampire and thralls can use.
- Each room gets procedural dressing from its type, never random clutter: tables, chairs, sofas and chaises, pillars, statues, curtains, fountains, bookshelves, beds, barrels, alcoves for private moments. Solid objects block movement AND line of sight. Low objects (chairs, rugs) block movement only.
- Layout reference: a grid of rooms where every wall has gaps leading into neighbouring rooms, like a floor plan with doors between adjacent rooms. Scale it up and make it grand.

======================================== 3. LOOK AND ATMOSPHERE
========================================

- Distinct floor per room: marble checkerboard, red carpet runners, dark wood, flagstone.
- Dynamic lighting: dark vignette over everything, candle and torch light pools with flicker, a cool moonlight shaft through windows. Rooms are lit only near light sources.
- Characters are stylized top-down figures with a clear facing direction: men in blue/grey tunics, women in rose/violet gowns, children smaller, guards with a helmet glint. The vampire is pale with a flowing black-and-crimson cape. Thralls look like normal women but have a faint crimson aura visible to the player only, and crimson eyes when alone with you.
- CLAIMED rooms visibly transform: crimson drapes drop, candles turn red, your sigil banners unfurl, thralls kneel or recline in seductive poses. Rewarding conquest in the world itself is the main visual payoff.
- Blood is persistent and physical: spatter and pools stay on the floor, fade slowly to dark stains, and can be tracked as footprints. Bodies remain about 25s (with wounds and pools), then crumble to ash.
- A red heart-pulse when a thrall is made, and a speech bubble with icons for every NPC state.

======================================== 4. PEOPLE
========================================
Start with 40 people: 16 men (4 are guards), 20 women, 4 children. Population cap 90.

Roles are cosmetic plus light stat changes: noble, servant, musician, cook, guard (men only). Every person wanders, sits, chats with others in pairs, flirts, dances in the ballroom, eats in the dining hall, and so on. They walk between rooms through doors using room-graph navigation plus local steering. The palace must feel alive even if the player stands still.

Base stats (put ALL numbers in one CONFIG object so they can be tuned):
Vampire: 100 vitality, deals about 14 dps
Man: 42 HP, deals 11 dps
Guard: 60 HP, deals 14 dps
Woman: 30 HP, deals 5 dps
Thrall: 55 HP, deals 13 dps, loyal until death
Child: 15 HP, never fights, flees, cannot be damaged (see section 0)
Speeds in tiles/sec: human walk 2.2, human flee 4.0, vampire walk 3.0, vampire dash 6.5 for 1.2s, thrall 3.2.

======================================== 5. VISION AND HEARING (shown on screen)
========================================

- Every person has a 60 degree field-of-view cone, 7 tiles of range, drawn on screen as a translucent fan (about 28 rays). Walls and solid objects stop the rays, so they cannot see past obstacles.
- Cone colors show state: soft green means calm, yellow means suspicious, red means alarmed. Cones follow head turns.
- Raycast with tile DDA and cache it per frame. Only draw cones for NPCs the player can see or has revealed.
- Hearing: noise events have a radius that passes through walls with falloff. A quiet conversion or seduction is 2 tiles, a man's death struggle is 6 tiles, and a scream is 12 tiles. Hearing makes NPCs turn and investigate. It does not identify you by itself.
- Player view: the player sees the full room they are in, but people in other rooms show only when in line of sight or through the BLOOD SENSE ability (see 7).
- Exposure ring: a ring around the vampire is green when no free human has line of sight on you (safe to feed) and red when someone does.

======================================== 6. SECRECY, SUSPICION AND ALARM
========================================
Nobody knows what you are. Walking, talking and standing near people is harmless. Each person tracks what they know:
sawBody, heardNoise, knowsVampire (identity), rumor.

What raises suspicion:

- Seeing you bite or fight: sets knowsVampire = true instantly for anyone with line of sight (fangs flash).
- BLOODY STATUS: after a kill or a rough feeding, you have blood on your mouth and cape. Anyone who sees you bloody gets a strong suspicion bump (two bumps in a row means they know). Clean up at the Bathing Chamber basin, a fountain, or have a thrall bring you a cloth. Show a visible blood stain on your sprite so the player can read it.
- Seeing your dash: a small suspicion bump only.
- Seeing a corpse: raises the palace alert and sends people to search the room. It does not reveal your identity. Blood trails and footprints lead searchers toward where you went, so thralls should clean them (see 9).
- Seeing a thrall kill someone: the witness knows "a murderer is here" but not who is behind it.

How the alarm spreads (the core tension): knowledge is information, not a global flag.

- Anyone who knows runs to the nearest other person, guard, or alarm bell. After 1 second within 2.5 tiles of someone else, the knowledge transfers (a "!" bubble hops from head to head).
- A person below 40% HP who escapes a fight becomes a witness: they flee and scream. Screams are heard 12 tiles away.
- Men who know and are above 50% HP arm up and hunt you in groups. Women who know flee toward guards or the bell. Children run to the nearest adult.
- Reaching the bell rings it and the whole palace is alerted.

Alert levels with escalating effects:
0 Calm: normal life.
1 Uneasy: a body was found. Guards patrol more, people glance around.
2 Hunt: at least one free human knows. Men arm up and search.
3 Lockdown: 3 or more know, or the bell rang. Armory opens, doors lock behind guards, torch-bearing militia hunt with wider cones.

HYPNOTIC GAZE counters spread: used on someone who knows before they pass it on, it erases their last 20 seconds of memory.

======================================== 7. THE VAMPIRE (player)
========================================
Vitality is your health AND your energy. Hold it carefully.

- Move: virtual joystick or WASD.
- BITE (primary): attacks the nearest adult human or thrall in reach (about 1.2 tiles). Children cannot be bitten.
- CHARM (new, for women): the quiet route. Approach a calm, unaware woman and hold CHARM: sustain eye contact inside her cone while a "temptation ring" fills (about 2.5s, faster if she is flirting or already tipsy at the Dining Hall, slower if she is near her companion). Success: she follows you, flushed and willing, to a secluded alcove or bedchamber (any room with a curtain), where the conversion happens silently (noise radius 2, no struggle, no blood). Failure: she becomes suspicious and backs off. Charm on a woman who already saw something is a fail and a scream risk.
- DASH: short burst of speed, costs 5 vitality.
- HYPNOTIC GAZE: hold 1.5s on someone in your cone. Erases the last 20s of memory and hushes children for 60s. Costs 8 vitality, 10s cooldown.
- BLOOD SENSE: for 4s, reveals every person and their cone through walls. Costs 4 vitality, 15s cooldown.
- DRAG CORPSE: pick up a body and carry it slowly to a coffin, wardrobe or cellar to hide it. It leaves a blood trail while carried.
- EMBRACE (thralls): tap a thrall in a private moment to hold her close. She swoons, a tender animation plays (silhouette or fade, no nudity), and you gain +6 vitality. 20s cooldown per thrall.
- Feeding restores vitality: man kill +25, woman conversion +10 (+14 if charmed instead of forced), sacrificing a thrall +30.
- Regen: +1.5/s inside Claimed rooms, +0.2/s elsewhere.

======================================== 8. COMBAT AND STRUGGLE
========================================
Biting starts a grapple. The target is locked in place, struggles, and strikes back. Both lose strength during the struggle. Targets are never helpless. Violence is graphic (see section 0): blood sprays on each hit, wounds open, the victim's face and hands show the struggle.

- Kill time on a man is about 3.0s. Forced conversion time on a woman is about 2.0s. Charmed conversion is silent (see CHARM).
- Anyone else who sees the fight and is armed or loyal joins in: men and guards attack you, thralls attack them.
- Balance targets (verify these in code, see section 15):
  1v1 vs a man: you win and lose about 30-35% vitality.
  1v2 men at full vitality: you win only barely, or die. At 50% vitality or less you die.
  1v3: you lose unless thralls fight beside you.
  With 3 thralls beside you, 1v4 men becomes winnable. Thralls die in the fighting, so losing them is the real cost.
- Breaking off a fight (dash away) leaves the target wounded and bleeding, which makes them a witness AND leaves a blood trail. A half-dead witness is the main way the player gets exposed, so the player must finish what they start.

======================================== 9. THRALLS
========================================
Conversion: a woman who is bitten or charmed successfully becomes a thrall. A red pulse marks the moment and she says a line of devotion. Thralls cannot be converted back and cannot reproduce.

Behavior:

- COVERT MODE: if any free human has line of sight or is within earshot, thralls act exactly like normal people and say nothing. Only a faint aura shows for the player.
- ALONE WITH YOU: crimson eyes, they bow, lean on you, kiss your hand, trace your cape, and speak in devoted, flirtatious bubbles.
- They serve you: bring goblets (small vitality bonus), stand guard, bow, dance for you in a claimed ballroom.
- They fight for you and rally when you are attacked within 10 tiles.
- Autonomous helpers: they hide corpses on their own ("Master, I'll take care of it"), mop up blood stains and trails, act as lookouts at doors and ping you when a free human approaches, and bring you a cloth if you are bloody and unseen.

Commands (tap or click a thrall to select it, double-tap to select all in the room):

- Tap floor: Go and Hold (guard a spot or door).
- Tap a free human: Kill (she hunts and kills them).
- Long-press a free human: Lure (she invites them to a chosen room or alcove, to wait for you).
- Tap a corpse: Dispose. Tap blood: Clean.
- Tap yourself: Follow.

If you attack your own thrall, she does not resist. She is delighted to die by your hand. Sacrificing a thrall gives +30 vitality. Dialogue (show as speech bubbles, pick randomly, never the same line twice in a row):

- When you attack her: "Kill me, I am your slave." / "My afterlife is yours, take it!" / "Take what is yours, Master." / "Gladly, my lord." / "Drink deep, Master."
- After you kill someone: "Good job, Master." / "Magnificent, Master." / "They will not be missed." / "You are glorious when you hunt."
- When ordered: "As you wish." / "It will be done." / "Yes, my lord."
- Conversion: "I was always yours." / "Master... I see now." / "Command me." / "Bite me again... please."
- Dying in battle: "For you, Master!" / "My blood is yours!" / "Tell them I smiled."
- Idle in private: "The night is ours." / "You honor me, Master." / "I am yours, in every way." / "Stay with me a little longer."

======================================== 10. CHILDREN AND REPRODUCTION
========================================

- Two free adults (one man, one woman), both calm, flirt, form a couple, and retreat to a bedchamber. Children are cleared from that room first. The curtains draw, silhouettes show behind the sheer canopy, hearts float up, and the music swells. Everything stays implied. After about 12 seconds a child appears in the room. Cooldown 30s per couple. Cap at 90 people.
- A child grows into an adult after 15 seconds (puberty). Before then they cannot reproduce. A boy becomes a man and a girl becomes a woman.
- Children cannot be bitten, killed, charmed, turned or damaged, and they are firewalled from all sensual content (section 0). They are witnesses. If a child sees you feeding or fighting, they run to the nearest adult. GAZE hushes them for 60s.
- Thralls and the vampire cannot reproduce. The only way you grow your population is by converting women.
- Killing all men stops reproduction entirely. This is a core strategic option.

======================================== 11. CONQUEST AND WINNING
========================================

- A room is CLAIMED when it holds at least 1 thrall and no free human for 8 seconds. It transforms visually (see section 3) and heals you. If a free human walks in, it reverts after 8 seconds.
- A DOMINION bar shows the percentage of rooms claimed.
- WIN: every room claimed and no free human left alive. Play a short ending: camera sweeps the palace, banners, kneeling thralls, the chandelier lights crimson.
- LOSE: vitality reaches 0. You are "staked", the screen fades to ash, and a retry button appears.
- Medals shown on the end screen: Unseen (never exposed), Swift (under 6 min), Loyal (lost no thralls), Bloodless (never sacrificed a thrall), Seducer (converted at least 10 women by Charm), Spotless (never seen bloody).
- End screen: stats, seed, best time, "Again" button, and a canvas-rendered share card ("I conquered the palace in 6:42. 14 thralls. Never seen."). The share card contains no gore or sensual imagery, so it is safe to post anywhere.

======================================== 12. HUD AND CONTROLS
========================================

- Top: Dominion bar, alert level icon (candles, 0-3), clock.
- Left bottom: joystick. Right bottom: BITE (large), CHARM, GAZE, SENSE, DASH buttons with cooldown rings.
- Vitality: a blood-red vial on the left edge that sloshes and cracks when low.
- A small "bloody / clean" icon next to the vial.
- Keyboard: WASD, Space = Bite, C = Charm, E = Gaze, Q = Sense, Shift = Dash, F = drag corpse, mouse for thrall commands.
- Context prompts float near targets: green outline = safe to bite, red = seen.

======================================== 13. AUDIO AND JUICE
========================================

- Ambient chamber music made with oscillators (harpsichord plus pad), tempo and tension rising with alert level. A warm, slow, sultry pad plays during charm, embrace and bedchamber scenes.
- Distinct cues: bite (wet, sharp), thrall pulse (a low pulse), heartbeat when low vitality, scream, bell, door creak. Each has a visual twin.
- Juice: screen shake on bites and lockdown, vignette pulses with the heartbeat, hit-stop on kills, slow-mo on a conversion, blood particles, squash/stretch on speech bubbles, vibration via navigator.vibrate.

======================================== 14. PACING
========================================

- Start: a calm minute to learn the crowd. First bite or charm should be possible in under 30 seconds.
- Mid game: thralls multiply your options. Use lures, lookouts, cleaning and corpse disposal to stay hidden.
- Late game: guards and militia hunt you, so you rely on a thrall army and claimed rooms.
- Difficulty comes from the number of men, guard routes and alert escalation. Every run uses a new seed.

======================================== 15. QUALITY BAR AND TESTS
========================================

- Hidden debug mode (?debug=1) shows CONFIG sliders (including goreLevel and mature), NPC knowledge states, and a headless balance test that simulates 1v1, 1v2, 1v3 and thrall-supported fights, verifying the targets in section 8.
- Verify: cones are blocked by walls and objects, information spreads only through proximity, dead and converted NPCs update Dominion correctly, blood stains persist and get cleaned, bloody status raises suspicion and clears at a basin, and alerts fall back to Calm after about 60s without a witness.
- Code organization: separate systems (map, vision, AI, combat, blood, thralls, UI, audio) in clear sections, with all tunables in CONFIG.
