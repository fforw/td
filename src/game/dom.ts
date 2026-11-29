/**
 * What can go into an element: null and false leave it out, for parts shown on a condition
 */
export type Child = Node | string | null | false

/**
 * Creates an element with the given properties and children
 */
export function el<K extends keyof HTMLElementTagNameMap>(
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


/**
 * Returns the children without those left out, for replaceChildren()
 */
export function present(children: Child[]): (Node | string)[]
{
    return children.filter(child => child !== null && child !== false)
}
