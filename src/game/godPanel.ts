import { MONSTER_TYPES } from "../monster/spawns"
import { el, present } from "./dom"
import type LevelScene from "./levelScene"
import type { LevelMapState } from "./levelScene"

/**
 * TEMP god mode: the controls for a level next to its map: revealing it, where the hero is, to find the place again in a
 * bug report or on the test pages, and looking for a kind of monster
 */
export default class GodPanel
{
    readonly element = el("div", { className: "god-panel" })
    /** the kind of monster picked to look for, as an index into MONSTER_TYPES */
    private type = 0

    /**
     * @param found     called when the hero got to a monster that was looked for
     * @param revealed  called when the level got revealed, for its map to show everything
     */
    constructor(private readonly found: () => void, private readonly revealed: () => void)
    {
    }

    /**
     * Shows the controls for a level
     *
     * @param campaignSeed  seed of the campaign
     * @param levelSeed     seed of the level
     * @param hero          where the hero the view is with is, from the map of the level
     */
    fill(level: Pick<LevelScene, "revealed" | "godFind">, campaignSeed: number, levelSeed: number, { hero }: LevelMapState): void
    {
        const where = `campaign ${campaignSeed}, level ${levelSeed}`
            + (hero ? `, face ${hero.face}, x ${hero.x.toFixed(3)}, z ${hero.z.toFixed(3)}` : "")
        const status = el("p", { className: "god-status" })
        const show = (text: string) => {
            status.textContent = text
        }
        const types = el("select", { title: "Kind of monster to look for" },
            ...MONSTER_TYPES.map(({ name }, index) => el("option", { value: String(index), selected: index === this.type }, name)))
        types.onchange = () => {
            this.type = types.selectedIndex
        }
        const find = () => {
            const { name, kind } = MONSTER_TYPES[this.type]
            const found = level.godFind(kind)
            if (found === "found")
            {
                this.found()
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
        this.element.replaceChildren(...present([
            el("h3", {}, "God mode"),
            level.revealed ? null : el("button", {
                type: "button",
                title: "Show the whole level and what is where",
                onclick: () => {
                    level.revealed = true
                    this.revealed()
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
}
