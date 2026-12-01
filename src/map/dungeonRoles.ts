import type Prando from "prando"

import type { Corridor } from "./dungeonCorridors"
import { clearestSpot, type FixtureSpot, outerSpot } from "./fixtures"

/**
 * Chance of a level to have a second exit off the main path
 */
export const SIDE_EXIT_CHANCE = 0.2

/**
 * Half the width and depth of an exit in world units
 */
export const EXIT_HALF_SIZE = 0.3

/**
 * How close to the middle of an exit in world units a hero has to be to take it
 */
export const EXIT_REACH = 0.6

/**
 * What the connections of the rooms of a level say about them. The rooms and corridors are a tree, with the first room, which
 * is the largest and has the main exit, as its root. Corridors can fork, so the tree goes through their faces. The heroes come
 * in at the other end of the main path, in the deepest room.
 */
export interface RoomRoles
{
    /** how far the rooms are from the first room in faces of the way, about, Infinity for a room that can't be reached */
    depths: number[]
    /** room each room gets reached through, -1 for the first room and for rooms that can't be reached */
    parents: number[]
    /** door each room gets entered by from its parent, as the face in the room and the one outside, null without parent */
    entries: (readonly [number, number] | null)[]
    /**
     * door the way to each room leaves its parent by, as the face in the parent and the one outside, null without parent.
     * Rooms that branch off the same corridor share it.
     */
    departures: (readonly [number, number] | null)[]
    /** rooms from the first room to the deepest one, in that order, so from the main exit to the entrance */
    mainPath: number[]
    /** room furthest off the main path, in steps along the corridors, null if the main path has all rooms */
    farBranch: number | null
}

/**
 * Corridor as far as the roles go
 */
export type RoleCorridor = Pick<Corridor, "faces" | "fromFace" | "toFace">

/**
 * An exit of a level
 */
export interface LevelExit extends FixtureSpot
{
    room: number
}


/**
 * Works out what role the rooms of a level play
 *
 * @param rooms     faces of each room of the level
 * @param corridors corridors between the rooms
 */
export function findRoomRoles(rooms: readonly (readonly number[])[], corridors: readonly RoleCorridor[]): RoomRoles
{
    const roomOf = new Map(rooms.flatMap((faces, room) => faces.map(face => [face, room] as const)))
    // rooms are one node each, so -1 - room, corridor faces are their own, so global face ids
    const nodeOf = (face: number) => -1 - (roomOf.get(face) ?? -1 - face)
    const links = new Map<number, [number, number][]>()
    const link = (a: number, b: number) => {
        const node = nodeOf(a)
        links.set(node, [...links.get(node) ?? [], [a, b]])
    }
    for (const { faces, fromFace, toFace } of corridors)
    {
        const path = [fromFace, ...faces, toFace]
        for (let i = 1; i < path.length; i++)
        {
            link(path[i - 1], path[i])
            link(path[i], path[i - 1])
        }
    }

    const depths = rooms.map(() => Infinity)
    const parents = rooms.map(() => -1)
    const entries: (readonly [number, number] | null)[] = rooms.map(() => null)
    const departures: (readonly [number, number] | null)[] = rooms.map(() => null)
    if (rooms.length > 0)
    {
        depths[0] = 0
    }

    // the room and door the way to a corridor face comes from
    const ways = new Map<number, { depth: number, room: number, door: readonly [number, number] }>()
    const open = rooms.length > 0 ? [-1] : []
    while (open.length > 0)
    {
        const node = open.pop()!
        const room = node < 0 ? -1 - node : -1
        const way = room >= 0 ? { depth: depths[room], room, door: null } : ways.get(node)!
        for (const [face, next] of links.get(node) ?? [])
        {
            const nextNode = nodeOf(next)
            const door = way.door ?? [face, next] as const
            const nextRoom = roomOf.get(next)
            if (nextRoom === undefined)
            {
                if (!ways.has(nextNode) && nextNode !== node)
                {
                    ways.set(nextNode, { depth: way.depth + 1, room: way.room, door })
                    open.push(nextNode)
                }
            }
            else if (nextRoom !== way.room && depths[nextRoom] === Infinity)
            {
                // getting through a room takes about as many faces as it is across
                depths[nextRoom] = way.depth + Math.sqrt(rooms[nextRoom].length)
                parents[nextRoom] = way.room
                entries[nextRoom] = [next, face]
                departures[nextRoom] = door
                open.push(nextNode)
            }
        }
    }

    let deepest = 0
    depths.forEach((depth, room) => {
        if (depth !== Infinity && depth > depths[deepest])
        {
            deepest = room
        }
    })
    const mainPath = [deepest]
    while (parents[mainPath[0]] >= 0)
    {
        mainPath.unshift(parents[mainPath[0]])
    }

    let farBranch: number | null = null
    let furthest = 0
    depths.forEach((depth, room) => {
        if (depth !== Infinity)
        {
            let off = 0
            for (let on = room; !mainPath.includes(on); on = parents[on])
            {
                off++
            }
            if (off > furthest)
            {
                furthest = off
                farBranch = room
            }
        }
    })
    return { depths, parents, entries, departures, mainPath, farBranch }
}


/**
 * Returns the room the heroes come in by: the deepest one, at the end of the main path, which is as far from the main exit
 * in the first room as it gets
 *
 * @param rooms     faces of each room of the level
 * @param corridors corridors between the rooms
 */
export function entranceRoom(rooms: readonly (readonly number[])[], corridors: readonly RoleCorridor[]): number
{
    const { mainPath } = findRoomRoles(rooms, corridors)
    return mainPath[mainPath.length - 1]
}


/**
 * Returns the exits of a level: always one in the first room, the largest, at the start of the main path, which is as far
 * from the entrance as it gets, and sometimes one on the branch furthest off of it.
 *
 * @param rooms     faces of each room of the level
 * @param corridors corridors between the rooms
 * @param openings  centers of the faces to stay away from
 * @param centerOf  returns the center of a face in world units
 * @param random    random numbers, for the same level to always have the same exits
 */
export function placeExits(
    rooms: readonly (readonly number[])[],
    corridors: readonly RoleCorridor[],
    openings: readonly (readonly number[])[],
    centerOf: (face: number) => readonly number[],
    random: Prando
): LevelExit[]
{
    const { mainPath, farBranch } = findRoomRoles(rooms, corridors)
    const exitIn = (room: number): LevelExit => ({
        room,
        // a level can't go without, even if there is no good place
        ...(outerSpot(rooms[room], openings, centerOf, random) ?? clearestSpot(rooms[room], openings, centerOf))
    })
    const main = exitIn(mainPath[0])
    // after the first number, which hardly changes between seeds next to each other
    return farBranch !== null && random.next() < SIDE_EXIT_CHANCE ? [main, exitIn(farBranch)] : [main]
}
