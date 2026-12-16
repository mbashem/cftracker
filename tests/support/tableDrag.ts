import { screen, within } from "@testing-library/react";
import { vi } from "vitest";

/** Supplies row geometry and the browser APIs jsdom lacks so dnd kit's real sensors can run. */
export function mockTableDragLayout() {
    const restorers = [
        mockMethod(document, "getAnimations", () => []),
        mockMethod(Element.prototype, "getAnimations", () => []),
        mockMethod(Element.prototype, "animate", () => ({ finished: Promise.resolve(), cancel() {} })),
        mockMethod(Element.prototype, "scrollIntoView", () => undefined),
        mockMethod(Element.prototype, "setPointerCapture", () => undefined),
    ];
    class MockObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", MockObserver);
    vi.stubGlobal("IntersectionObserver", MockObserver);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    const tableBounds = new DOMRect(0, 0, 400, 50 + rows.length * 60);
    for (let container: HTMLElement | null = table; container; container = container.parentElement) {
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(tableBounds);
    }
    vi.spyOn(table.querySelector("tbody")!, "getBoundingClientRect").mockReturnValue(tableBounds);
    rows.forEach((row, index) => {
        row.style.boxSizing = "border-box";
        vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50 + index * 60, 400, 60));
    });
    const overlay = document.querySelector<HTMLElement>("[data-dnd-overlay]");
    if (overlay) {
        vi.spyOn(overlay, "getBoundingClientRect").mockImplementation(() => {
            const [horizontal, vertical] = overlay.style.getPropertyValue("--dnd-translate").split(" ");
            return new DOMRect(
                parseFloat(overlay.style.getPropertyValue("--dnd-left")) + (parseFloat(horizontal) || 0),
                parseFloat(overlay.style.getPropertyValue("--dnd-top")) + (parseFloat(vertical) || 0),
                parseFloat(overlay.style.getPropertyValue("--dnd-width")),
                parseFloat(overlay.style.getPropertyValue("--dnd-height")),
            );
        });
    }
    restorers.push(mockMethod(document, "elementFromPoint", (_x: number, y: number) => (
        rows[Math.floor((y - 50) / 60)] ?? document.body
    )));
    return () => {
        for (const restore of restorers) restore();
        vi.unstubAllGlobals();
    };
}

/** Restores the window's original method when the drag test ends. */
function mockMethod<Args extends unknown[]>(target: object, key: string, value: (...args: Args) => unknown) {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, value });
    return () => {
        if (original) Object.defineProperty(target, key, original);
        else Reflect.deleteProperty(target, key);
    };
}
