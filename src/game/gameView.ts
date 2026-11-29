import {
    type Campaign,
    type Explorer,
    type Hero,
    type Impression,
    type Job,
    type Journey,
    type Mission,
    overworld,
    type PatchKind,
    type PatchNode
} from "./campaign"
import { campaignLevel, gainXp, levelXp, monsterSkill } from "./campaignLevel"
import { attemptSeed, levelSeed } from "../map/generateDungeon"
import { heldItems } from "../meeple/character"
import { MONSTER_TYPES } from "../monster/spawns"
import {
    carryGold, carryOut, currentGear, enterJob, enterLevel, fall, fallenToCarry, hasArrived, hasFallen, isAway, jobDays, leaveLevel,
    loseGear, returnHome, startJob
} from "./heroes"
import { addGear, type Gear, gearName, isThrown, spendGear } from "./gear"
import { renderGauge } from "./gauge"
import CastleScene, { type Walker } from "./castleScene"
import type { PadAction, PadInput } from "./gamepad"
import type { PadTarget, Prompt } from "./gamepadControl"
import { dayMarks } from "./journey"
import LevelMap from "./levelMap"
import { KEY_HINTS, keyAction, keySlot } from "./keySteer"
import LevelScene, { GOD_MODE, type LevelHero, type LevelMapState } from "./levelScene"
import SceneBox from "../scene/SceneBox"
import { type ExploreTarget, mapContent, type MapMarker, type MissionMarker } from "./mapContent"
import MapSheet from "./mapSheet"
import { loadOptions, saveOptions } from "./options"
import Portraits, { meepleSitter } from "./portraits"
import { advanceDay, frontier, type MissionRoute, startMission } from "./missions"
import SimWorld from "./SimWorld"
import { exportSave, importSave, type SaveStore } from "./storage"
import { impressionOf } from "./patchKinds"
import { price } from "./tavern"

/**
 * Placeholder icons per patch kind until the game has its own icon set
 */
const KIND_ICONS: Record<PatchKind, string> = {
    CASTLE: "🏰",
    EMPTY: "🌲",
    DUNGEON: "💀",
    TREASURE: "💰",
    TEMPLE: "⛩️"
}

const KIND_NAMES: Record<PatchKind, string> = {
    CASTLE: "Castle",
    EMPTY: "Wilderness",
    DUNGEON: "Dungeon",
    TREASURE: "Treasure",
    TEMPLE: "Temple"
}

const IMPRESSION_ICONS: Record<Impression, string> = {
    safe: "🌿",
    dangerous: "⚠️"
}

const IMPRESSION_NAMES: Record<Impression, string> = {
    safe: "Looked safe",
    dangerous: "Looked dangerous"
}

/**
 * Most report lines and notices shown
 */
const MAX_REPORTS = 5
const MAX_NOTICES = 3

/**
 * Hit points of a hero outside after getting carried out of a level
 */
const HP_CARRIED_OUT = 1

/**
 * Walking speed of heroes, explorers have their own
 */
const HERO_SPEED = 1


type Child = Node | string | null | false

function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<HTMLElementTagNameMap[K]> = {},
    ...children: Child[]
): HTMLElementTagNameMap[K]
{
    const elem = Object.assign(document.createElement(tag), props)
    for (const child of children)
    {
        if (child)
        {
            elem.append(child)
        }
    }
    return elem
}


function present(children: Child[]): (Node | string)[]
{
    return children.filter(child => child !== null && child !== false)
}


/**
 * Returns what an explorer has to tell about the unknown patches on the way, for the end of a report line
 */
function passedNote({ passed }: Mission): string
{
    if (!passed)
    {
        return ""
    }
    const dangerous = passed.filter(({ kind }) => impressionOf(kind) === "dangerous").length
    return ", passing " + passed.length + " unknown " + (passed.length === 1 ? "patch" : "patches") +
        (dangerous ? " (" + dangerous + " looked dangerous)" : "")
}


/**
 * Returns the walking style of a meeple, which follows from the id like the look
 */
function gaitOf(id: number): number
{
    return id * 0.618 % 1
}


/**
 * Returns what a report says an explorer found out
 */
function missionResult(campaign: Campaign, mission: Mission): string
{
    const { explorer, target, failed } = mission
    if (failed)
    {
        return explorer.name + " found no way to " + target + passedNote(mission)
    }
    const { kind, q, r } = overworld(campaign).patches[target]
    return explorer.name + " found " + KIND_ICONS[kind] + " " + KIND_NAMES[kind] + " at " + q + "/" + r + passedNote(mission)
}


/**
 * Returns what using a piece of gear is called
 */
function useLabel({ kind }: Gear): string
{
    return isThrown(kind) ? "Throw" : "Cast"
}


/**
 * The castle in 3D with the HUD over it, running missions and reports in a corner. The map is a popup over the paused 3D
 * view, with a smaller popup on top to start a mission from what was clicked on it. The view can leave the castle to follow
 * someone on a journey. The DOM parts are small, so every change renders them all again; the 3D scene and the sheet of the
 * map stay.
 */
export default class GameView implements PadTarget
{
    private readonly root: HTMLElement
    private campaign: Campaign
    private readonly store: SaveStore

    /** null where the browser has no WebGL */
    private castle: CastleScene | null

    /** the level last looked at, kept while the view is elsewhere */
    private level: LevelScene | null = null

    /** key of the patch the level is at */
    private levelTarget: string | null = null

    /** map of the level, made along with it */
    private levelMap: LevelMap | null = null

    private sheet: MapSheet

    private sim: SimWorld

    private readonly portraits = new Portraits(() => this.render())

    private readonly hud = el("div", { className: "hud" })
    private readonly info = el("div", { className: "info" })
    /** the HUD in the lower left corner while the view is with a hero in a level */
    private readonly gauge = el("div", { className: "gauge", hidden: true })
    private readonly notices = el("div", { className: "notices" })
    private readonly popup = el("div", { className: "popup", hidden: true })
    private readonly levelMapPopup = el("div", { className: GOD_MODE ? "popup god" : "popup", hidden: true })
    /** TEMP god mode: the controls left of the map of a level */
    private readonly godPanel = el("div", { className: "god-panel" })
    /** TEMP god mode: the kind of monster picked to look for, as an index into MONSTER_TYPES */
    private godType = 0
    private readonly dialog = el("div", { className: "popup mission-popup", hidden: true })
    private readonly optionsPopup = el("div", { className: "popup mission-popup", hidden: true })

    private readonly options = loadOptions()

    /** marker a mission is being set up for */
    private selected: MissionMarker | null = null

    /** hero picked for the mission */
    private pickedHero: number | null = null

    /** someone is about to leave and waiting for the route to be found */
    private sending = false

    private reports: string[] = []

    /** latest route for a hero, for the target and the amount of known land in its key */
    private heroRoute: { key: string, route: MissionRoute | null } | null = null

    /** what happened out of sight and hasn't been dismissed */
    private news: string[] = []

    /** id of the explorer or hero the view follows, null for the castle */
    private following: number | null = null
    /** campaign level reported last, null until the first render of a campaign */
    private levelShown: number | null = null

    /** mission just finished by the explorer the view follows, who stays there for now */
    private finished: Mission | null = null

    /** a controller is in charge */
    private padMode = false
    /** what the keys and the mouse do in a level, shown while they steer */
    private readonly keyHints = el("div", { className: "pad-prompts key-hints", hidden: true })
    /** what goes on in a scene in the level */
    private readonly sceneBox = new SceneBox(actor => this.level?.actorOnScreen(actor) ?? null)

    constructor(root: HTMLElement, campaign: Campaign, store: SaveStore)
    {
        this.root = root
        this.campaign = campaign
        this.store = store
        this.castle = this.createCastle()
        this.sheet = this.createSheet()
        this.sim = new SimWorld(campaign.seed)

        // a click on the backdrop closes a popup
        this.popup.addEventListener("click", ev => {
            if (ev.target === this.popup)
            {
                this.closeMap()
            }
        })
        this.levelMapPopup.addEventListener("click", ev => {
            if (ev.target === this.levelMapPopup)
            {
                this.closeLevelMap()
            }
        })
        this.dialog.addEventListener("click", ev => {
            if (ev.target === this.dialog)
            {
                this.closeDialog()
            }
        })
        this.optionsPopup.addEventListener("click", ev => {
            if (ev.target === this.optionsPopup)
            {
                this.closeOptions()
            }
        })
        window.addEventListener("keydown", ev => {
            // leaving a hero alone takes a key or the mouse, which is a risk in the middle of a fight, on purpose
            if (ev.key === "Escape" && this.inScene() && this.dialog.hidden && this.optionsPopup.hidden)
            {
                this.sceneBox.leave()
            }
            else if (ev.key === "Escape" && !this.closePopup() && this.following !== null && !this.inScene())
            {
                this.follow(null)
            }
            else
            {
                this.steerKey(ev)
            }
        })
        window.addEventListener("keyup", ev => {
            // also keeps the space bar from pressing a button that still has the focus
            if (this.level?.keys.keyUp(ev.code))
            {
                ev.preventDefault()
            }
        })

        this.render()
    }

    /**
     * Closes the topmost popup, if any
     *
     * @returns true if a popup was closed
     */
    private closePopup(): boolean
    {
        if (!this.optionsPopup.hidden)
        {
            this.closeOptions()
            return true
        }
        if (!this.dialog.hidden)
        {
            this.closeDialog()
            return true
        }
        if (!this.levelMapPopup.hidden)
        {
            this.closeLevelMap()
            return true
        }
        if (!this.popup.hidden)
        {
            this.closeMap()
            return true
        }
        return false
    }

    scope(): Element[]
    {
        const { hud, info, notices, popup, dialog, optionsPopup } = this
        if (!optionsPopup.hidden)
        {
            return [optionsPopup]
        }
        if (!dialog.hidden)
        {
            return [dialog]
        }
        if (!this.levelMapPopup.hidden)
        {
            return [this.levelMapPopup, hud]
        }
        if (this.inScene())
        {
            return [this.sceneBox.element]
        }
        const around = [hud, info, notices, document.getElementById("sound")!]
        return popup.hidden ? around : [popup, ...around]
    }

    prompts(): Prompt[]
    {
        const { dialog, popup, optionsPopup, following, castle } = this
        if (this.canSteer())
        {
            return [...this.steerPrompts(), { glyph: "menu", label: "Options" }]
        }
        if (this.inScene() && dialog.hidden && optionsPopup.hidden)
        {
            const kind = this.level!.playingScene!.beat?.kind
            return [
                ...(kind === "choice" || kind === "trade" ? [{ glyph: "move", label: "Choose" } as const] : []),
                ...(kind === "choice" || kind === "say" || kind === "show"
                    ? [{ glyph: "confirm", label: kind === "choice" ? "Select" : "Go on" } as const]
                    : []),
                ...(kind === "trade" ? [{ glyph: "confirm", label: "Buy" } as const, { glyph: "back", label: "Leave" } as const] : []),
                { glyph: "menu", label: "Options" }
            ]
        }
        const prompts: Prompt[] = [{ glyph: "move", label: "Move" }, { glyph: "confirm", label: "Select" }]
        if (!dialog.hidden || !optionsPopup.hidden)
        {
            return [...prompts, { glyph: "back", label: "Back" }]
        }
        if (!this.levelMapPopup.hidden)
        {
            return [
                { glyph: "move", label: "Move" },
                { glyph: "confirm", label: "Go there" },
                { glyph: "back", label: "Close map" },
                { glyph: "menu", label: "Options" }
            ]
        }
        if (!popup.hidden)
        {
            prompts.push({ glyph: "back", label: "Close map" })
        }
        else
        {
            if (following !== null)
            {
                prompts.push({ glyph: "back", label: "To the castle" })
            }
            prompts.push({ glyph: "map", label: "Map" })
        }
        if (following === null && !this.inFight())
        {
            prompts.push({ glyph: "endDay", label: "End day" })
        }
        prompts.push({ glyph: "menu", label: "Options" })
        if (popup.hidden && castle)
        {
            prompts.push(
                { glyph: "look", label: "Look" },
                { glyph: "zoomOut", label: "Out" },
                { glyph: "zoomIn", label: "In" }
            )
        }
        return prompts
    }

    /**
     * Returns what to show for steering the hero the view is with, which depends on what they carry
     */
    private steerPrompts(): Prompt[]
    {
        const { following } = this
        const hero = this.heroById(following!)
        const { item, leftItem } = heldItems(hero.character)
        const { gear } = hero
        return [
            { glyph: "run", label: "Move" },
            { glyph: "look", label: "Aim" },
            { glyph: "dash", label: "Dash" },
            ...(item ? [{ glyph: "attack", label: "Attack" } as const] : []),
            ...(leftItem ? [{ glyph: "block", label: "Block" } as const] : []),
            ...(gear.length > 0 ? [{ glyph: "use", label: useLabel(gear[currentGear(hero)]) } as const] : []),
            ...(gear.length > 1 ? [{ glyph: "pick", label: "Gear" } as const] : []),
            ...(this.level?.nearChest(following!) ? [{ glyph: "confirm", label: "Open" } as const] : []),
            ...(this.level?.nearSwitch(following!) ? [{ glyph: "confirm", label: "Switch off" } as const] : []),
            ...(this.level?.nearStranger(following!) ? [{ glyph: "confirm", label: "Talk" } as const] : []),
            ...(this.level?.nearExit(following!) ? [{ glyph: "confirm", label: "Leave" } as const] : []),
            { glyph: "endDay", label: "Light" },
            ...(!this.inFight() ? [{ glyph: "map", label: "Map" } as const] : [])
        ]
    }

    act(action: Exclude<PadAction, "confirm">): void
    {
        const { dialog, popup, optionsPopup, following } = this
        if (action === "menu")
        {
            if (optionsPopup.hidden)
            {
                this.openOptions()
            }
            else
            {
                this.closeOptions()
            }
        }
        else if (action === "back")
        {
            // a scene has to be played through, but a trade can be left
            if (this.inScene() && dialog.hidden && optionsPopup.hidden)
            {
                this.sceneBox.leave()
            }
            else if (!this.closePopup() && following !== null && !this.inScene())
            {
                this.follow(null)
            }
        }
        else if (dialog.hidden && optionsPopup.hidden && this.levelMapPopup.hidden)
        {
            if (action === "endDay")
            {
                if (following === null)
                {
                    this.endDay()
                }
            }
            else if (popup.hidden)
            {
                this.openMap()
            }
            else
            {
                this.closeMap()
            }
        }
    }

    look(yaw: number, pitch: number, zoom: number): void
    {
        if (this.popup.hidden && this.optionsPopup.hidden)
        {
            if (this.viewedLevelJob())
            {
                this.level?.zoom(zoom)
            }
            else
            {
                this.castle?.look(yaw, pitch, zoom)
            }
        }
    }

    steer(input: PadInput): boolean
    {
        if (this.canSteer())
        {
            this.level?.steer(input)
            return true
        }
        return false
    }

    steerAct(action: Exclude<PadAction, "menu">): void
    {
        // the map button opens the map of the level, the end of the day button toggles the light there
        if (action === "map")
        {
            this.openLevelMap()
        }
        else
        {
            this.level?.act(action)
        }
    }

    /**
     * Has a key that went down steer the hero in the level, or do what a button of a controller does there
     */
    private steerKey(ev: KeyboardEvent): void
    {
        const { level } = this
        const { target, code } = ev
        if (!level || ev.ctrlKey || ev.metaKey || ev.altKey || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
            || target instanceof HTMLSelectElement)
        {
            return
        }
        const action = keyAction(code)
        if (this.inScene() && this.dialog.hidden && this.optionsPopup.hidden)
        {
            if (action === "confirm" && !ev.repeat)
            {
                ev.preventDefault()
                this.sceneBox.confirm()
            }
            return
        }
        if (!this.canSteer())
        {
            // the key for the map of the level also puts it away again
            if (action === "map" && !ev.repeat && !this.levelMapPopup.hidden)
            {
                this.closeLevelMap()
            }
            return
        }
        if (level.keys.keyDown(code))
        {
            ev.preventDefault()
        }
        else if (keySlot(code) !== null)
        {
            ev.preventDefault()
            if (!ev.repeat)
            {
                level.chooseGear(keySlot(code)!)
            }
        }
        else if (action && !ev.repeat)
        {
            ev.preventDefault()
            this.steerAct(action)
        }
    }

    /**
     * Shows what the keys and the mouse do while they steer a hero in a level
     */
    private updateKeyHints(): void
    {
        const { keyHints, campaign, following } = this
        const shown = !this.padMode && this.canSteer()
        keyHints.hidden = !shown
        this.root.classList.toggle("key-steered", shown)
        if (!shown)
        {
            return
        }
        const hero = this.heroById(following!)
        const { item, leftItem } = heldItems(hero.character)
        const { gear } = hero
        const hints: [string, string][] = [
            [KEY_HINTS.move, "Move"],
            [KEY_HINTS.aim, "Aim"],
            [KEY_HINTS.dash, "Dash"],
            ...(item ? [[KEY_HINTS.attack, "Attack"] as [string, string]] : []),
            ...(leftItem ? [[KEY_HINTS.block, "Block"] as [string, string]] : []),
            ...(gear.length > 0 ? [[KEY_HINTS.use, useLabel(gear[currentGear(hero)])] as [string, string]] : []),
            ...(gear.length > 1 ? [[KEY_HINTS.pick, "Gear"] as [string, string]] : []),
            [KEY_HINTS.confirm, "Open / Leave / Talk"],
            [KEY_HINTS.light, "Light"],
            [KEY_HINTS.map, "Map"]
        ]
        keyHints.replaceChildren(...hints.map(([key, label]) => el("span", {}, el("kbd", {}, key), label)))
    }

    /**
     * Returns the job of the hero the view is with inside a level, if any
     */
    private viewedLevelJob(): Job | undefined
    {
        const { campaign, following } = this
        return campaign.jobs.find(job => job.heroId === following && job.inside)
    }

    /**
     * Returns whether a controller steers the hero in the level right now
     */
    private canSteer(): boolean
    {
        const { popup, dialog, optionsPopup, levelMapPopup } = this
        return popup.hidden && dialog.hidden && optionsPopup.hidden && levelMapPopup.hidden && !!this.viewedLevelJob() && !this.inScene()
    }

    /**
     * Returns whether the view is with a hero in a scene
     */
    private inScene(): boolean
    {
        return !!this.level?.playingScene && !!this.viewedLevelJob()
    }

    /**
     * Shows what goes on in the scene of the level, if the view is with it
     */
    private showScene(): void
    {
        this.sceneBox.show(this.inScene() ? this.level!.playingScene : null)
    }

    setPadMode(active: boolean): void
    {
        this.padMode = active
        this.sheet.showAllArrows(active)
        this.updateKeyHints()
    }

    private createCastle(): CastleScene | null
    {
        let castle: CastleScene | null = null
        try
        {
            castle = new CastleScene(this.campaign.seed, () => this.openMap(), () => this.endDay())
            castle.setWaddling(this.options.waddle)
        }
        catch (e)
        {
            console.error("No 3D view", e)
        }
        this.root.replaceChildren(
            ...(castle ? [castle.element, castle.compass] : [el("p", { className: "no-3d" }, "The 3D view needs WebGL.")]),
            this.hud,
            this.gauge,
            this.info,
            this.notices,
            this.sceneBox.element,
            this.keyHints,
            this.popup,
            this.levelMapPopup,
            this.dialog,
            this.optionsPopup
        )
        return castle
    }

    private createSheet(): MapSheet
    {
        const sheet = new MapSheet(this.campaign.seed, () => this.hud.offsetHeight)
        sheet.showAllArrows(this.padMode)
        return sheet
    }

    private openMap(): void
    {
        this.popup.hidden = false
        this.render()
    }

    private closeMap(): void
    {
        this.popup.hidden = true
        this.selected = null
        this.dialog.hidden = true
        this.render()
    }

    /**
     * Opens the map of the level the view is in over the paused level, which takes being out of a fight
     */
    private openLevelMap(): void
    {
        const { levelMap, levelMapPopup } = this
        const mapState = this.viewedLevelJob() && !this.inFight() ? this.level?.mapState() : null
        if (!levelMap || !mapState)
        {
            return
        }
        levelMapPopup.hidden = false
        this.updateKeyHints()
        levelMapPopup.replaceChildren(levelMap.element)
        // TEMP god mode
        if (GOD_MODE)
        {
            this.fillGodPanel(mapState)
            levelMapPopup.append(this.godPanel)
        }
        levelMap.extras.replaceChildren(
            el("span", { className: "map-north", title: "North is up, like the view when it starts" }, "N ↑"),
            el("button", {
                type: "button",
                className: "close",
                title: "Back to the level",
                onclick: () => this.closeLevelMap()
            }, "✕")
        )
        const { clientWidth, clientHeight } = levelMapPopup
        const { paddingLeft, paddingRight, paddingTop, paddingBottom } = getComputedStyle(levelMapPopup)
        levelMap.update(
            mapState,
            clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight),
            clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)
        )
        this.render()
    }

    /**
     * TEMP god mode: shows the controls for the level next to its map: revealing it, where the hero is, to find the place
     * again in a bug report or on the test pages, and looking for a kind of monster
     */
    private fillGodPanel({ hero }: LevelMapState): void
    {
        const level = this.level!
        const where = `campaign ${this.campaign.seed}, level ${this.levelMap!.seed}`
            + (hero ? `, face ${hero.face}, x ${hero.x.toFixed(3)}, z ${hero.z.toFixed(3)}` : "")
        const status = el("p", { className: "god-status" })
        const show = (text: string) => {
            status.textContent = text
        }
        const types = el("select", { title: "Kind of monster to look for" },
            ...MONSTER_TYPES.map(({ name }, index) => el("option", { value: String(index), selected: index === this.godType }, name)))
        types.onchange = () => {
            this.godType = types.selectedIndex
        }
        const find = () => {
            const { name, kind } = MONSTER_TYPES[this.godType]
            const found = level.godFind(kind)
            if (found === "found")
            {
                this.closeLevelMap()
            }
            else
            {
                show(found === "none"
                    ? `There is no ${name} in this level.`
                    : found === "unsafe"
                        ? `There is no safe place near the ${name}.`
                        : "The hero can't go now.")
            }
        }
        this.godPanel.replaceChildren(...present([
            el("h3", {}, "God mode"),
            level.revealed ? null : el("button", {
                type: "button",
                title: "Show the whole level and what is where",
                onclick: () => {
                    level.revealed = true
                    this.openLevelMap()
                }
            }, "👁 Reveal"),
            el("div", { className: "god-where" },
                el("code", {}, where),
                el("button", {
                    type: "button",
                    title: "Copy where the hero is",
                    onclick: () => navigator.clipboard.writeText(where).then(() => show("Copied."), () => show("Could not copy."))
                }, "Copy")
            ),
            el("div", { className: "god-find" },
                types,
                el("button", { type: "button", title: "Go to a safe place near the closest monster of the kind", onclick: find }, "Find")
            ),
            status
        ]))
    }

    private closeLevelMap(): void
    {
        this.levelMapPopup.hidden = true
        this.render()
    }

    private openDialog(marker: MissionMarker): void
    {
        this.selected = marker
        this.pickedHero = null
        this.dialog.hidden = false
        this.render()
    }

    private closeDialog(): void
    {
        this.selected = null
        this.dialog.hidden = true
        this.render()
    }

    /**
     * Opens the options over whatever is on the screen, with the 3D view paused like for the map, see updateScenes()
     */
    private openOptions(): void
    {
        this.optionsPopup.hidden = false
        this.render()
    }

    private closeOptions(): void
    {
        this.optionsPopup.hidden = true
        this.render()
    }

    private setWaddling(waddle: boolean): void
    {
        this.options.waddle = waddle
        saveOptions(this.options)
        this.castle?.setWaddling(waddle)
    }

    private heroById(id: number): Hero
    {
        return this.campaign.heroes.find(hero => hero.id === id)!
    }

    private changed(): void
    {
        this.store.save(this.campaign)
        this.render()
    }

    private follow(id: number | null): void
    {
        this.following = id
        this.levelMapPopup.hidden = true
        this.finished = null
        this.castle?.follow(id)
        this.render()
        this.showScene()
    }

    /**
     * Returns whether a hero in the level is in a fight, see LevelScene.inFight(). A fight waits for as long as it takes
     * for others to get there, but the days don't go on around it.
     */
    private inFight(): boolean
    {
        const { campaign, level } = this
        return !!level && campaign.jobs.some(job => job.inside && level.inFight(job.heroId))
    }

    private endDay(): void
    {
        if (this.inFight())
        {
            return
        }
        const { campaign, following } = this
        const { patches } = overworld(campaign)
        const due = campaign.missions.filter(m => m.endDay <= campaign.day + 1)
        const arriving = campaign.jobs.filter(j => j.endDay === campaign.day + 1)

        advanceDay(campaign)

        for (const { heroId, target, returning, gold } of arriving)
        {
            const hero = campaign.heroes.find(h => h.id === heroId)!
            if (returning)
            {
                const report = hero.name + " is back at " + campaign.castleName + (gold ? " with 🪙 " + gold : "")
                this.reports.unshift("Day " + campaign.day + ": " + report)
                if (heroId === following)
                {
                    this.follow(null)
                }
                else
                {
                    this.news.unshift("🛡️ " + report)
                }
                continue
            }
            const { kind } = patches[target]
            this.reports.unshift(
                "Day " + campaign.day + ": " + hero.name + " got to " + KIND_ICONS[kind] + " " + KIND_NAMES[kind] +
                " at " + target
            )
        }

        for (const mission of due)
        {
            const result = missionResult(campaign, mission)
            this.reports.unshift("Day " + campaign.day + ": " + result)
            if (mission.explorer.id === following)
            {
                this.finished = mission
            }
            else
            {
                this.news.unshift("🧭 " + result)
            }
        }
        this.reports.length = Math.min(this.reports.length, MAX_REPORTS)
        this.news.length = Math.min(this.news.length, MAX_NOTICES)
        this.changed()
    }

    private enter({ heroId, target }: Job): void
    {
        const { campaign } = this
        const hero = campaign.heroes.find(h => h.id === heroId)!
        const { kind } = overworld(campaign).patches[target]
        const place = KIND_ICONS[kind] + " " + KIND_NAMES[kind] + " at " + target
        // only dungeons have levels so far, and it takes the 3D view to be in one
        const inLevel = kind === "DUNGEON" && !!this.castle
        if (inLevel)
        {
            enterLevel(campaign, heroId)
        }
        else
        {
            enterJob(campaign, heroId)
        }
        this.report(hero.name + (inLevel ? " went into " : " is back from ") + place)
        this.store.save(campaign)
        if (inLevel && !this.popup.hidden)
        {
            this.closeMap()
        }
        this.follow(inLevel ? heroId : null)
    }

    /**
     * @param carried   got carried out rather than walking out
     */
    private leftLevel(heroId: number, carried = false): void
    {
        const { campaign } = this
        const job = campaign.jobs.find(j => j.heroId === heroId)!
        const hero = campaign.heroes.find(h => h.id === heroId)!
        const [robbed, reset] = carried ? carryOut(campaign, heroId) : [0, leaveLevel(campaign, heroId)]
        if (reset && this.levelTarget === job.target)
        {
            // built anew when next shown. Not disposed right away, as this can come from the middle of one of its frames.
            this.levelTarget = null
        }
        this.report(
            hero.name + (carried ? " got carried out of " : " came out of ") + this.levelPlace(job.target) +
            (robbed ? " and robbed of 🪙 " + robbed : "")
        )
        if (this.following === heroId && !job.way)
        {
            // nobody gets to see those without a way outside, they are left to the notices
            this.follow(null)
        }
        if (!carried)
        {
            this.carryFallen(job.target)
        }
        this.changed()
    }

    /**
     * Has a hero fall in a level. They lie there while someone else still stands in it, or else get carried out with
     * everyone else who fell in there.
     */
    private fell(heroId: number): void
    {
        const { campaign } = this
        const { target } = campaign.jobs.find(j => j.heroId === heroId)!
        fall(campaign, heroId)
        if (!fallenToCarry(campaign, target).length)
        {
            this.report(campaign.heroes.find(h => h.id === heroId)!.name + " fell in " + this.levelPlace(target))
        }
        this.carryFallen(target)
        this.changed()
    }

    /**
     * Carries those who fell out of the level at the given patch, once nobody stands in it anymore
     */
    private carryFallen(target: string): void
    {
        for (const id of fallenToCarry(this.campaign, target))
        {
            this.campaign.jobs.find(j => j.heroId === id)!.hp = HP_CARRIED_OUT
            this.leftLevel(id, true)
        }
    }

    private levelPlace(target: string): string
    {
        const { kind } = overworld(this.campaign).patches[target]
        return KIND_ICONS[kind] + " " + KIND_NAMES[kind] + " at " + target
    }

    private report(line: string): void
    {
        this.reports.unshift("Day " + this.campaign.day + ": " + line)
        this.reports.length = Math.min(this.reports.length, MAX_REPORTS)
    }

    private sendHome({ heroId }: Job): void
    {
        returnHome(this.campaign, heroId)
        this.changed()
    }

    private sendHero(route: MissionRoute): void
    {
        const { campaign, selected, pickedHero } = this
        if (selected && pickedHero !== null)
        {
            startJob(campaign, pickedHero, selected.key, route)
            this.closeDialog()
            this.changed()
        }
    }

    /**
     * Returns the route for a hero to the given patch, null while it is being looked for. More known land can open up a
     * way, so it looks again after each discovery.
     */
    private routeForHero(target: string): MissionRoute | null
    {
        const { campaign } = this
        const known = Object.values(overworld(campaign).patches).filter(node => node.state === "discovered").length
        const key = target + "@" + known
        if (this.heroRoute?.key !== key)
        {
            const request: { key: string, route: MissionRoute | null } = { key, route: null }
            this.heroRoute = request
            this.sim.heroRoute(campaign, target).then(
                route => {
                    if (this.heroRoute === request)
                    {
                        request.route = route
                        this.render()
                    }
                },
                e => console.error("No route to " + target, e)
            )
        }
        return this.heroRoute!.route
    }

    private hire(explorer: Explorer): void
    {
        const { campaign, selected } = this
        if (selected)
        {
            const target = selected.key
            this.sending = true
            this.render()
            this.sim.route(campaign, target).then(
                route => {
                    this.sending = false
                    // the route takes a moment, in which a click may have changed things
                    if (campaign === this.campaign && campaign.tavern.includes(explorer) && frontier(campaign).includes(target))
                    {
                        startMission(campaign, explorer.id, target, route)
                        if (this.selected === selected)
                        {
                            this.closeDialog()
                        }
                        if (this.finished?.explorer === explorer)
                        {
                            // off again, the view can't stay with them where they were
                            this.follow(null)
                        }
                        this.changed()
                    }
                },
                e => {
                    this.sending = false
                    console.error("No route to " + target, e)
                    this.render()
                }
            )
        }
    }

    /**
     * Returns the journey the view follows and what it is about, if any
     */
    private followedJourney(): Mission | Job | undefined
    {
        const { campaign, following, finished } = this
        return finished ??
            campaign.missions.find(m => m.explorer.id === following) ??
            campaign.jobs.find(j => j.heroId === following)
    }

    /**
     * Returns everyone on a journey who can be seen, plus an explorer the view stays with after their report
     */
    private walkers(): Walker[]
    {
        const { campaign, finished } = this
        const { seed, day } = campaign
        const walker = (id: number, speed: number, dex: number, journey: Journey, homeward = false): Walker[] => {
            if (!journey.way)
            {
                return []
            }
            const [reached, next] = dayMarks(journey, day)
            return [{ id, look: meepleSitter(seed, id).look, gait: gaitOf(id), dex, way: journey.way, speed, reached, next, homeward }]
        }
        return [
            ...campaign.missions.flatMap(m => walker(m.explorer.id, m.explorer.speed, m.explorer.dex, m)),
            ...campaign.jobs.filter(j => !j.inside).flatMap(j => walker(j.heroId, HERO_SPEED, campaign.heroes.find(h => h.id === j.heroId)!.character.stats.dex, j, j.returning)),
            ...(finished ? walker(finished.explorer.id, finished.explorer.speed, finished.explorer.dex, finished) : [])
        ]
    }

    /**
     * Returns the patches shown in 3D: what is known, and what someone the view follows is crossing or heading to. The
     * latter doesn't make them known, they are just there to walk on.
     */
    private shownPatches(): Pick<PatchNode, "q" | "r" | "kind">[]
    {
        const { patches } = overworld(this.campaign)
        const journey = this.followedJourney()
        return [
            ...Object.values(patches).filter(node => node.state === "discovered"),
            ...(journey?.way && "explorer" in journey ? [...(journey.passed ?? []), patches[journey.target]].filter(Boolean) : [])
        ]
    }

    /**
     * Returns everyone in the level at the given patch
     */
    private levelHeroes(target: string): LevelHero[]
    {
        const { campaign } = this
        return campaign.jobs.filter(job => job.inside && job.target === target).map(({ heroId, face, hp }) => {
            const hero = campaign.heroes.find(h => h.id === heroId)!
            const { character } = hero
            return {
                id: heroId,
                look: meepleSitter(campaign.seed, heroId).look,
                gait: gaitOf(heroId),
                dex: character.stats.dex,
                str: character.stats.str,
                hp: hp ?? character.stats.hp,
                maxHp: character.stats.hp,
                gear: hero.gear,
                currentGear: currentGear(hero),
                ...heldItems(character),
                ...(face !== undefined ? { face } : {})
            }
        })
    }

    /**
     * Shows the scene the view is in, which is the level of the hero it is with or else the castle, and runs it unless a
     * popup with its own way of being paused is over it. One level is kept at a time.
     */
    private updateScenes(): void
    {
        const { campaign, castle, popup, optionsPopup, root } = this
        const job = this.viewedLevelJob()
        if (job && this.levelTarget !== job.target)
        {
            this.level?.dispose()
            const { q, r } = overworld(campaign).patches[job.target]
            const { target } = job
            const seed = attemptSeed(levelSeed(campaign.seed, q, r), campaign.attempts?.[target] ?? 0)
            this.levelMap = new LevelMap(seed)
            this.levelMap.onJump = face => {
                if (this.level?.jumpTo(face))
                {
                    this.closeLevelMap()
                }
            }
            this.level = new LevelScene(
                seed,
                (id, face) => {
                    const moved = this.campaign.jobs.find(j => j.heroId === id)
                    if (moved?.inside)
                    {
                        moved.face = face
                        this.store.save(this.campaign)
                    }
                },
                id => this.leftLevel(id),
                (id, hp) => {
                    this.campaign.jobs.find(j => j.heroId === id)!.hp = hp
                    this.changed()
                },
                id => this.fell(id),
                campaign.chests[job.target] ??= {},
                (id, gold) => {
                    if (gold > 0)
                    {
                        carryGold(this.campaign, id, gold)
                    }
                    this.changed()
                },
                () => this.render(),
                campaign.explored[target],
                explored => {
                    if (this.levelTarget !== target)
                    {
                        // the level started anew, and this one is only around until the next one is shown
                        return
                    }
                    this.campaign.explored[target] = explored
                    this.store.save(this.campaign)
                    // happens once at most, as there is nothing more to explore after
                    if (this.level?.spent())
                    {
                        this.render()
                    }
                },
                {
                    knows: concept => !!this.campaign.concepts?.includes(concept),
                    learn: concept => {
                        const concepts = this.campaign.concepts ??= []
                        if (!concepts.includes(concept))
                        {
                            concepts.push(concept)
                            this.store.save(this.campaign)
                        }
                    },
                    monsterSkill: monsterSkill(campaignLevel(campaign.xp)),
                    achieve: deed => {
                        gainXp(this.campaign, deed)
                        this.changed()
                    },
                    gold: id => this.campaign.jobs.find(j => j.heroId === id)?.gold ?? 0,
                    pay: (id, gold) => {
                        const paying = this.campaign.jobs.find(j => j.heroId === id)!
                        paying.gold = (paying.gold ?? 0) - gold
                        this.changed()
                    },
                    spendGear: (id, index) => {
                        const hero = this.heroById(id)
                        hero.currentGear = spendGear(hero.gear, index, currentGear(hero))
                        this.changed()
                    },
                    // comes while the view gets rendered, which shows it anyway
                    loseGear: (id, kind, count) => {
                        loseGear(this.heroById(id), kind, count)
                        this.store.save(this.campaign)
                    },
                    findGear: (id, gear) => {
                        const hero = this.heroById(id)
                        addGear(hero.gear, gear)
                        this.report(hero.name + " found " + gearName(gear).replace(/^1 /, "a ").toLowerCase())
                        this.changed()
                    },
                    pickGear: (id, index) => {
                        this.heroById(id).currentGear = index
                        this.changed()
                    }
                },
                () => {
                    this.showScene()
                    this.render()
                }
            )
            this.level.setFacts(campaign.facts?.[target] ?? [])
            this.level.onFacts = facts => {
                (this.campaign.facts ??= {})[target] = facts
                this.store.save(this.campaign)
            }
            this.levelTarget = job.target
            root.prepend(this.level.element)
        }
        const levelTarget = this.levelTarget
        if (levelTarget !== null)
        {
            this.level!.setHeroes(this.levelHeroes(levelTarget))
        }
        if (job)
        {
            this.level!.setFocus(job.heroId)
        }

        const running = popup.hidden && optionsPopup.hidden && this.levelMapPopup.hidden
        if (this.level)
        {
            this.level.element.hidden = !job
            this.level.setRunning(running && !!job)
        }
        if (castle)
        {
            castle.element.hidden = castle.compass.hidden = !!job
            castle.setRunning(running && !job)
        }
    }

    private render(): void
    {
        const { campaign } = this
        const level = campaignLevel(campaign.xp)
        if (this.levelShown !== null && level > this.levelShown)
        {
            this.report("The campaign reached level " + level)
        }
        this.levelShown = level
        this.updateScenes()
        this.castle?.show(this.shownPatches())
        this.castle?.setWalkers(this.walkers())
        this.hud.replaceChildren(...present(this.renderHud()))
        this.updateGauge()
        // in a level only the missions stay, to switch between heroes without the reports covering the dungeon
        const reports = this.viewedLevelJob() ? null : this.renderReports()
        this.info.replaceChildren(...present([this.renderMissions(), reports]))
        this.info.hidden = this.info.childElementCount === 0
        this.notices.replaceChildren(...present([this.renderFollowed(), ...this.renderArrivals(), ...this.renderNews()]))
        if (!this.popup.hidden)
        {
            this.popup.replaceChildren(this.sheet.element)
            this.sheet.extras.replaceChildren(
                el("span", { className: "map-north", title: "North is up, like N on the compass" }, "N ↑"),
                el("button", {
                    type: "button",
                    className: "close",
                    title: "Back to the castle",
                    onclick: () => this.closeMap()
                }, "✕")
            )
            this.sheet.update(mapContent(campaign), marker => this.renderMarker(marker), target => this.openDialog(target))
        }
        if (!this.dialog.hidden && this.selected)
        {
            this.dialog.replaceChildren(
                this.selected.type === "explore" ? this.renderExplorers(this.selected) : this.renderHeroes(this.selected)
            )
        }
        if (!this.optionsPopup.hidden)
        {
            this.optionsPopup.replaceChildren(this.renderOptions())
        }
        this.updateKeyHints()
        document.title = campaign.castleName + ", day " + campaign.day + " - Treasure & Dread"
    }

    /**
     * Shows the hit points and gear of the hero the view is with in a level, along with the campaign level
     */
    private updateGauge(): void
    {
        const { campaign, gauge, level } = this
        const job = this.viewedLevelJob()
        gauge.hidden = !job
        this.root.classList.toggle("gauged", !!job)
        if (!job)
        {
            return
        }
        const hero = this.heroById(job.heroId)
        const reached = campaignLevel(campaign.xp)
        const from = levelXp(reached)
        gauge.replaceChildren(...renderGauge({
            level: reached,
            xpGained: campaign.xp - from,
            xpNeeded: levelXp(reached + 1) - from,
            hp: job.hp ?? hero.character.stats.hp,
            maxHp: hero.character.stats.hp,
            gear: hero.gear.map(piece => ({ piece, left: piece.count - (isThrown(piece.kind) ? level?.gearOut(hero.id, piece.kind) ?? 0 : 0) })),
            currentGear: currentGear(hero)
        }))
    }

    private renderHud(): Child[]
    {
        const { campaign } = this
        return [
            el("span", { className: "castle" }, campaign.subtitle),
            el("span", { className: "day" }, "Day " + campaign.day),
            el("span", { className: "gold", title: "Gold" }, "🪙 " + campaign.gold),
            el("span", {
                className: "campaign-level",
                title: "Campaign level, with " + campaign.xp + " of " + levelXp(campaignLevel(campaign.xp) + 1) + " experience for the next"
            }, "⭐ " + campaignLevel(campaign.xp)),
            el("button", {
                type: "button",
                className: "end-day",
                // whoever the view follows sets the pace of the days
                disabled: this.following !== null || this.inFight(),
                title: this.inFight() ? "Not in the middle of a fight" : "",
                onclick: () => this.endDay()
            }, "End day"),
            el("button", {
                type: "button",
                className: "pad-start",
                // in a level it is the map of the level
                onclick: () => this.viewedLevelJob()
                    ? this.levelMapPopup.hidden ? this.openLevelMap() : this.closeLevelMap()
                    : this.popup.hidden ? this.openMap() : this.closeMap()
            }, "🗺️ Map"),
            __DEV && el("span", { className: "dev" },
                el("button", { type: "button", onclick: () => exportSave(campaign) }, "Export"),
                el("button", {
                    type: "button",
                    onclick: () => importSave().then(
                        loaded => {
                            this.campaign = loaded
                            this.levelShown = null
                            this.selected = null
                            this.popup.hidden = true
                            this.dialog.hidden = true
                            this.reports = []
                            this.news = []
                            this.heroRoute = null
                            this.following = null
                            this.finished = null
                            this.level?.dispose()
                            this.level = null
                            this.levelMap = null
                            this.levelMapPopup.hidden = true
                            this.levelTarget = null
                            // the old ones hold the edits of another timeline, even for the same seed
                            this.castle?.dispose()
                            this.castle = this.createCastle()
                            this.sheet.dispose()
                            this.sheet = this.createSheet()
                            this.sim.dispose()
                            this.sim = new SimWorld(loaded.seed)
                            this.changed()
                        },
                        e => alert(e.message)
                    )
                }, "Import")
            ),
            el("button", { type: "button", className: "options", title: "Options", onclick: () => this.openOptions() }, "⚙️")
        ]
    }

    private renderOptions(): HTMLElement
    {
        return el("section", { className: "mission small" },
            el("button", { type: "button", className: "close", title: "Back to the game", onclick: () => this.closeOptions() }, "✕"),
            el("h3", {}, "⚙️ Options"),
            el("label", { className: "option" },
                el("input", {
                    type: "checkbox",
                    className: "pad-start",
                    checked: this.options.waddle,
                    onchange: ev => this.setWaddling((ev.target as HTMLInputElement).checked)
                }),
                el("span", {},
                    "Waddle to destination",
                    el("small", {}, "Meeples on a journey go at their own slow pace instead of hurrying.")
                )
            )
        )
    }

    private renderMarker(marker: MapMarker): HTMLElement
    {
        const { type } = marker
        if (type === "poi")
        {
            const { kind, days, who } = marker
            if (days !== undefined)
            {
                return el("span", {
                    className: "marker poi away",
                    title: KIND_NAMES[kind] + ": " + (days ? "a hero gets there in " + days + "d" : "a hero is there")
                }, who ? this.renderMarkerHead(who) : null, KIND_ICONS[kind], el("small", {}, days ? "⏳" + days : "🚪"))
            }
            return el("button", {
                type: "button",
                className: "marker poi",
                title: KIND_NAMES[kind] + ": send a hero",
                onclick: () => this.openDialog(marker)
            }, KIND_ICONS[kind])
        }
        if (type === "targeted")
        {
            return el("span", {
                className: "marker targeted",
                title: "Explorer on the way"
            }, marker.who ? this.renderMarkerHead(marker.who) : null, "⏳" + marker.days)
        }
        return el("span", {
            className: "marker passed",
            title: IMPRESSION_NAMES[marker.impression]
        }, IMPRESSION_ICONS[marker.impression])
    }

    /**
     * Popup to hire an explorer for an unknown patch
     */
    private renderExplorers({ key, impression }: ExploreTarget): HTMLElement
    {
        const { campaign, sending } = this
        return el("section", { className: "mission small" },
            this.renderDialogClose(),
            el("h3", {}, "🧭 Unknown patch at " + key),
            el("p", { className: "hint" },
                (impression ? IMPRESSION_ICONS[impression] + " " + IMPRESSION_NAMES[impression] + ". " : "") +
                (sending ? "Getting ready…" : "Hire someone to have a look.")
            ),
            campaign.tavern.length === 0 && el("p", {}, "Nobody is around today."),
            ...campaign.tavern.map(explorer => el("div", { className: "explorer" },
                this.renderPortrait(explorer),
                el("span", { className: "name" }, explorer.name),
                el("span", { className: "stats" },
                    "speed " + explorer.speed.toFixed(2) + " · dex " + explorer.dex + " · wisdom " + explorer.wisdom +
                    (explorer.experience ? " · " + explorer.experience +
                        (explorer.experience === 1 ? " mission" : " missions") : "") +
                    " · leaves in " + (explorer.leavesOn - campaign.day) + "d"
                ),
                el("button", {
                    type: "button",
                    className: "pad-start",
                    disabled: sending,
                    onclick: () => this.hire(explorer)
                }, "🪙 " + price(explorer))
            ))
        )
    }

    /**
     * Popup to send one hero to a point of interest
     */
    private renderHeroes({ key, kind }: Extract<MapMarker, { type: "poi" }>): HTMLElement
    {
        const { campaign, pickedHero } = this
        const route = this.routeForHero(key)
        const blocked = route !== null && !route.reachable
        return el("section", { className: "mission" },
            this.renderDialogClose(),
            el("h3", {}, KIND_ICONS[kind] + " " + KIND_NAMES[kind] + " at " + key),
            el("p", { className: "hint" }, blocked
                ? "🚧 No known way there. Heroes only travel over discovered land, so explorers have to find one first."
                : "Who should go there?"
            ),
            ...campaign.heroes.map(hero => {
                const away = campaign.jobs.find(j => j.heroId === hero.id)
                const { stats, classes } = hero.character
                return el("label", { className: "explorer" + (away ? " away" : "") },
                    this.renderPortrait(hero),
                    el("span", { className: "name" }, hero.name + " · " + classes.join(", ")),
                    el("span", { className: "stats" },
                        "hp " + stats.hp + " · mp " + stats.mp + " · str " + stats.str + " · dex " + stats.dex +
                        (away ? " · " + this.jobStatus(away) : "")
                    ),
                    el("input", {
                        type: "radio",
                        className: "pad-start",
                        name: "hero",
                        checked: pickedHero === hero.id,
                        disabled: isAway(campaign, hero),
                        onchange: () => {
                            this.pickedHero = hero.id
                            this.render()
                        }
                    })
                )
            }),
            el("button", {
                type: "button",
                className: "launch",
                disabled: pickedHero === null || !route?.reachable,
                onclick: () => route && this.sendHero(route)
            }, route ? "Launch mission · " + jobDays(route.cost) + "d" : "Looking for a way…")
        )
    }

    private renderDialogClose(): HTMLElement
    {
        return el("button", { type: "button", className: "close", title: "Back to the map", onclick: () => this.closeDialog() }, "✕")
    }

    private renderPortrait({ id, name }: Explorer | Hero): HTMLElement
    {
        const { seed } = this.campaign
        const src = this.portraits.get(seed + "/" + id, () => meepleSitter(seed, id))
        return src
            ? el("img", { className: "portrait", src, alt: name })
            : el("span", { className: "portrait" })
    }

    /**
     * Returns the small floating head of someone, with their name to hover over
     */
    private renderHead({ id, name }: Pick<Explorer | Hero, "id" | "name">, className = "head"): HTMLElement
    {
        const { seed } = this.campaign
        const src = this.portraits.getHead(seed + "/" + id, () => meepleSitter(seed, id))
        return src
            ? el("img", { className, src, alt: name, title: name })
            : el("span", { className, title: name })
    }

    /**
     * Returns the head of someone on a map marker, to the left or right of it as it happens, which stays the same over all
     * renders
     */
    private renderMarkerHead(who: Pick<Explorer | Hero, "id" | "name">): HTMLElement
    {
        return this.renderHead(who, (this.campaign.seed ^ who.id) & 1 ? "head left" : "head")
    }

    private jobStatus(job: Job): string
    {
        const days = job.endDay - this.campaign.day
        const carried = job.gold ? ", carries 🪙 " + job.gold : ""
        if (job.inside)
        {
            return (hasFallen(job) ? "lies fallen inside" : "is inside") + carried
        }
        return (hasArrived(this.campaign, job) ? "waits to enter" : (job.returning ? "home in " : "gets there in ") + days + "d") + carried
    }

    /**
     * Returns the orders for a hero who got to the target of their job
     */
    private renderOrders(job: Job): HTMLElement[]
    {
        if (hasFallen(job))
        {
            return []
        }
        if (job.inside)
        {
            // without a 3D view there is no walking to an exit
            return !this.castle || this.level?.nearExit(job.heroId)
                ? [el("button", { type: "button", className: "enter", onclick: () => this.leftLevel(job.heroId) }, "Leave")]
                : []
        }
        return [
            el("button", { type: "button", className: "enter", onclick: () => this.enter(job) }, "Enter"),
            el("button", { type: "button", onclick: () => this.sendHome(job) }, "Return to " + this.campaign.castleName)
        ]
    }

    /**
     * Returns a line of the mission list, which binds the view to whoever it is about
     */
    private renderTarget(text: string, id: number | null, canFollow: boolean, who?: Explorer | Hero): HTMLElement
    {
        const active = this.following === id
        const head = who ? this.renderHead(who) : null
        return this.castle && canFollow
            ? el("button", {
                type: "button",
                className: "view-target" + (active ? " active" : ""),
                title: active ? "The view is here" : "Go there",
                onclick: () => {
                    if (!this.popup.hidden)
                    {
                        this.closeMap()
                    }
                    this.follow(id)
                }
            }, head, text)
            : el("div", {}, head, text)
    }

    private renderMissions(): HTMLElement | null
    {
        const { campaign, following, castle } = this
        if (campaign.missions.length === 0 && campaign.jobs.length === 0 && following === null)
        {
            return null
        }
        return el("section", { className: "missions" },
            el("h3", {}, "Missions"),
            castle && this.renderTarget("🏰 " + campaign.castleName, null, true),
            ...campaign.missions.map(({ explorer, target, endDay, way }) => this.renderTarget(
                "🧭 " + explorer.name + " → " + target + ", gets there in " + (endDay - campaign.day) + "d",
                explorer.id,
                !!way,
                explorer
            )),
            ...campaign.jobs.map(job => {
                const hero = campaign.heroes.find(h => h.id === job.heroId)!
                return this.renderTarget(
                    "🛡️ " + hero.name + " → " + (job.returning ? campaign.castleName : job.target) + ", " + this.jobStatus(job),
                    job.heroId,
                    !!job.way || !!job.inside,
                    hero
                )
            })
        )
    }

    /**
     * Returns what there is to say about the journey the view follows, and the order to enter once the hero is there
     */
    private renderFollowed(): HTMLElement | null
    {
        const { campaign, following, finished } = this
        if (finished)
        {
            return el("div", { className: "notice followed" }, "🧭 " + missionResult(campaign, finished))
        }
        const mission = campaign.missions.find(m => m.explorer.id === following)
        if (mission)
        {
            return el("div", { className: "notice followed" },
                "🧭 " + mission.explorer.name + " → " + mission.target + ", gets there in " + (mission.endDay - campaign.day) + "d"
            )
        }
        const job = campaign.jobs.find(j => j.heroId === following)
        if (!job)
        {
            return null
        }
        const { name } = campaign.heroes.find(h => h.id === job.heroId)!
        const { kind } = overworld(campaign).patches[job.target]
        const place = KIND_ICONS[kind] + " " + KIND_NAMES[kind]
        const spent = job.inside && this.levelTarget === job.target && this.level?.spent()
        return hasArrived(campaign, job)
            ? el("div", { className: "notice followed" },
                "🛡️ " + name + (hasFallen(job) ? " lies fallen in " : job.inside ? " is in " : " is at ") + place,
                ...spent ? [el("span", { className: "spent" }, "⚠️ All explored, no treasure left")] : [],
                ...this.renderOrders(job)
            )
            : el("div", { className: "notice followed" },
                "🛡️ " + name + " → " + (job.returning ? "🏰 " + campaign.castleName : place) + ", " + this.jobStatus(job)
            )
    }

    /**
     * Returns the notices of heroes waiting to enter out of sight, which stay until someone goes there
     */
    private renderArrivals(): HTMLElement[]
    {
        const { campaign, following, castle } = this
        return campaign.jobs
            .filter(job => hasArrived(campaign, job) && job.heroId !== following)
            .map(job => {
                const { kind } = overworld(campaign).patches[job.target]
                const { name } = campaign.heroes.find(h => h.id === job.heroId)!
                const where = hasFallen(job) ? " lies fallen in "
                    : job.inside ? this.level?.inFight(job.heroId) ? " is fighting in " : " is in " : " is at "
                const text = "🛡️ " + name + where + KIND_ICONS[kind] + " " + KIND_NAMES[kind]
                return el("div", { className: "notice" },
                    text,
                    ...castle && (job.way || job.inside)
                        ? [el("button", { type: "button", onclick: () => this.follow(job.heroId) }, "Go there")]
                        : this.renderOrders(job)
                )
            })
    }

    private renderNews(): HTMLElement[]
    {
        return this.news.map(line => el("div", { className: "notice" },
            line,
            el("button", {
                type: "button",
                className: "dismiss",
                title: "Dismiss",
                onclick: () => {
                    this.news = this.news.filter(other => other !== line)
                    this.render()
                }
            }, "✕")
        ))
    }

    private renderReports(): HTMLElement | null
    {
        if (this.reports.length === 0)
        {
            return null
        }
        return el("section", { className: "reports" },
            el("h3", {}, "Reports"),
            ...this.reports.map(line => el("div", {}, line))
        )
    }
}
