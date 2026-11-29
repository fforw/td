import type { Campaign, Explorer, Hero } from "./campaign"
import { IMPRESSION_ICONS, IMPRESSION_NAMES, jobStatus, KIND_ICONS, KIND_NAMES, kindLabel } from "./campaignText"
import { el } from "./dom"
import { isAway, jobDays } from "./heroes"
import type { ExploreTarget, MapMarker, MissionMarker } from "./mapContent"
import type { MissionRoute } from "./missions"
import type { Options } from "./options"
import type Portraits from "./portraits"
import { headImage, portraitImage } from "./portraits"
import { price } from "./tavern"

/*
 * What goes into the popups over the game: the markers on the map, the dialogs to start a mission from one, and the options
 */

/**
 * A point of interest on the map, which takes a hero
 */
export type PoiMarker = Extract<MapMarker, { type: "poi" }>

/**
 * What the dialogs to start a mission have the game do
 */
export interface MissionActions
{
    openDialog(marker: MissionMarker): void
    closeDialog(): void
    hire(explorer: Explorer): void
    pickHero(id: number): void
    sendHero(route: MissionRoute): void
}


/**
 * Returns the head of someone on a map marker, to the left or right of it as it happens, which stays the same over all
 * renders
 */
function markerHead(portraits: Portraits, seed: number, who: Pick<Explorer | Hero, "id" | "name">): HTMLElement
{
    return headImage(portraits, seed, who, (seed ^ who.id) & 1 ? "head left" : "head")
}


function dialogClose({ closeDialog }: MissionActions): HTMLElement
{
    return el("button", { type: "button", className: "close", title: "Back to the map", onclick: () => closeDialog() }, "✕")
}


/**
 * Returns a marker on the map
 */
export function renderMarker(campaign: Campaign, portraits: Portraits, marker: MapMarker, actions: MissionActions): HTMLElement
{
    const { seed } = campaign
    const { type } = marker
    if (type === "poi")
    {
        const { kind, days, who } = marker
        if (days !== undefined)
        {
            return el("span", {
                className: "marker poi away",
                title: KIND_NAMES[kind] + ": " + (days ? "a hero gets there in " + days + "d" : "a hero is there")
            }, who ? markerHead(portraits, seed, who) : null, KIND_ICONS[kind], el("small", {}, days ? "⏳" + days : "🚪"))
        }
        return el("button", {
            type: "button",
            className: "marker poi",
            title: KIND_NAMES[kind] + ": send a hero",
            onclick: () => actions.openDialog(marker)
        }, KIND_ICONS[kind])
    }
    if (type === "targeted")
    {
        return el("span", {
            className: "marker targeted",
            title: "Explorer on the way"
        }, marker.who ? markerHead(portraits, seed, marker.who) : null, "⏳" + marker.days)
    }
    return el("span", {
        className: "marker passed",
        title: IMPRESSION_NAMES[marker.impression]
    }, IMPRESSION_ICONS[marker.impression])
}


/**
 * Returns the dialog to hire an explorer for an unknown patch
 *
 * @param sending   someone is about to leave and waiting for the route to be found
 */
export function renderExplorers(
    { key, impression }: ExploreTarget,
    campaign: Campaign,
    portraits: Portraits,
    sending: boolean,
    actions: MissionActions
): HTMLElement
{
    return el("section", { className: "mission small" },
        dialogClose(actions),
        el("h3", {}, "🧭 Unknown patch at " + key),
        el("p", { className: "hint" },
            (impression ? IMPRESSION_ICONS[impression] + " " + IMPRESSION_NAMES[impression] + ". " : "") +
            (sending ? "Getting ready…" : "Hire someone to have a look.")
        ),
        campaign.tavern.length === 0 && el("p", {}, "Nobody is around today."),
        ...campaign.tavern.map(explorer => el("div", { className: "explorer" },
            portraitImage(portraits, campaign.seed, explorer),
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
                onclick: () => actions.hire(explorer)
            }, "🪙 " + price(explorer))
        ))
    )
}


/**
 * Returns the dialog to send one hero to a point of interest
 *
 * @param pickedHero    hero picked for the mission
 * @param route         way there for heroes, null while it is being looked for
 */
export function renderHeroes(
    { key, kind }: PoiMarker,
    campaign: Campaign,
    portraits: Portraits,
    pickedHero: number | null,
    route: MissionRoute | null,
    actions: MissionActions
): HTMLElement
{
    const blocked = route !== null && !route.reachable
    return el("section", { className: "mission" },
        dialogClose(actions),
        el("h3", {}, kindLabel(kind) + " at " + key),
        el("p", { className: "hint" }, blocked
            ? "🚧 No known way there. Heroes only travel over discovered land, so explorers have to find one first."
            : "Who should go there?"
        ),
        ...campaign.heroes.map(hero => {
            const away = campaign.jobs.find(j => j.heroId === hero.id)
            const { stats, classes } = hero.character
            return el("label", { className: "explorer" + (away ? " away" : "") },
                portraitImage(portraits, campaign.seed, hero),
                el("span", { className: "name" }, hero.name + " · " + classes.join(", ")),
                el("span", { className: "stats" },
                    "hp " + stats.hp + " · mp " + stats.mp + " · str " + stats.str + " · dex " + stats.dex +
                    (away ? " · " + jobStatus(campaign, away) : "")
                ),
                el("input", {
                    type: "radio",
                    className: "pad-start",
                    name: "hero",
                    checked: pickedHero === hero.id,
                    disabled: isAway(campaign, hero),
                    onchange: () => actions.pickHero(hero.id)
                })
            )
        }),
        el("button", {
            type: "button",
            className: "launch",
            disabled: pickedHero === null || !route?.reachable,
            onclick: () => route && actions.sendHero(route)
        }, route ? "Launch mission · " + jobDays(route.cost) + "d" : "Looking for a way…")
    )
}


/**
 * Returns the options dialog
 */
export function renderOptions(options: Options, close: () => void, setWaddling: (waddle: boolean) => void): HTMLElement
{
    return el("section", { className: "mission small" },
        el("button", { type: "button", className: "close", title: "Back to the game", onclick: () => close() }, "✕"),
        el("h3", {}, "⚙️ Options"),
        el("label", { className: "option" },
            el("input", {
                type: "checkbox",
                className: "pad-start",
                checked: options.waddle,
                onchange: ev => setWaddling((ev.target as HTMLInputElement).checked)
            }),
            el("span", {},
                "Waddle to destination",
                el("small", {}, "Meeples on a journey go at their own slow pace instead of hurrying.")
            )
        )
    )
}
