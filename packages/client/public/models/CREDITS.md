# 3D Model Credits & Licenses

## Bespoke Dark-Fantasy Mount, Creatures & Siege (Tripo Studio H2.5, rigged & animated in Blender)
Generated from custom studio dark-fantasy concept renders via Tripo Studio (`H2.5`, 2K PBR), decimated (UV-delimited), texture-capped to `1024px`, oriented (`-Y` Blender / `+Z` Three.js forward), custom-rigged, and animated (`Idle`, `Walk`, `Attack`, `Death`) in Blender:
- `dark_rider.glb` — Armored Chaos Knight on spiked warhorse with crimson barding & lance (467k→22k tris, 10-bone rig).
- `light_griffin.glb` — War griffin with weathered steel/antique-gold chest harness & spread eagle wings (147k→22k tris, 15-bone rig).
- `dark_dragon.glb` — Obsidian four-legged dragon with deep crimson wing membranes (152k→24k tris, 15-bone rig).
- `undead_dragon.glb` — Skeletal bone dracolich with tattered smoky-charcoal wings (156k→24k tris, 15-bone rig).
- `light_catapult.glb` — Heavy oak & hammered blackened-iron torsion catapult with granite boulder (501k→18k tris, 6-bone mechanical rig with 4 spinning wheels + throwing arm).

## Environment & Props (CC0 via Quaternius, `trebeljahr/quaternius-showcase`)
- `castle_light.glb`, `castle_dark.glb`, `castle_undead.glb`, `tower.glb`, `obs_tree.glb`, `obs_rock.glb`, `obs_pillar.glb`
- Weapons & armor accessories: `Axe_Double`, `Axe_Small`, `Bomb`, `Book1_Open`, `Claymore`, `Crossbow_2`, `Crown`, `Crystal1`, `Crystal3`, `Dagger`, `Helmet2`, `Scythe`, `Spear`, `Star`, `Skull`, `Sword_Big`, `Sword_big_Golden`, `Sword_Golden`.

## Humanoid Characters & Shared Animations (Adobe Mixamo free license)
All 21 humanoid heroes/summons use unique Mixamo rigs with downscaled 1024px (or 512px) embedded textures, selective diffuse recoloring (no runtime tint washes), and CC0 Quaternius weapons/accessories bound to Mixamo bones in Blender:
- **Light**: `light_paladin` (*Paladin J Nordstrom*), `light_archer` (*Erika Archer*, muted forest-slate ranger, ground arrow removed), `light_cleric` (*Castle Guard 01*, weathered ivory/gold surcoat + Sun Staff + Open Book), `light_archangel` (*Maria J J Ong*, antique ivory/gold 3-tier feathered wings on `Spine2` + halo + `Sword_big_Golden`), `light_angel` (*Knight D Pelegrini*, feathered wings + halo + `Sword_Golden`), `light_titan` (*Morak*, decimated ranged lightning caster).
- **Dark**: `dark_orc` (*Warrok* + handle-centered dark `Axe_Double`), `dark_bomber` (*Goblin D Shareyko* + hand/belt `Bomb`s), `dark_imp_master` (*MAW* + flaming skull staff), `dark_warlock` (*Nightshade* + violet crystal staff), `dark_efreet` (*Demon T Wiezzorek* + glowing `Sword_Big`), `dark_devil` (*Pumpkinhulk L Shaw* + bat wings + horns + flaming trident), `summon_imp` (*Maynard*, charred obsidian-ash recolor + solidified dark bat wings & horns).
- **Undead**: `undead_golem` (*Mutant*, basalt/moss recolor + shoulder `Crystal3` shards), `undead_crossbow` (*Arissa*, pale undead recolor + darkened `Crossbow_2` in `LeftHand` w/ venom bolt), `undead_necro` (*Akai E Espiritu*, hooded charcoal-emerald + skull staff), `undead_lich` (*Castle Guard 02*, frosted iron armor + iron `Crown` + frost crystal staff), `undead_vampire` (*Vampire*, unarmed claw duelist w/ twin back swords), `undead_death_knight` (*Ganfaul M Aure* + frost `Claymore`), `undead_wraith` (*Heraklios By A. Dizon* + cyan eyes + `Scythe`), `summon_skeleton` (*Skeletonzombie* + handle-centered rusty `Axe_Small`).
- Shared skinless animation clips (`anims/`): `idle` (native *Sword And Shield Idle*, 77f), `walk` (native *Sword And Shield Run*, In Place, 22f), `death` (native *Standing Death Backward 01*, 94f), `idle_staff` (native *Standing Torch Idle 01*, Mirrored, 191f), `attack_melee` (46f *Sword And Shield Slash*), `attack_melee_2`, `idle_heavy`, `walk_heavy`, `attack_heavy_1/2`, `attack_claw_1/2`, `idle_ranged`, `walk_ranged`, `attack_ranged/2`, `attack_cast/2`, `attack_throw`, `idle_neutral`, `walk_cast`, `dance_*`.
