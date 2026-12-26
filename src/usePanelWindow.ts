import { useEffect, type RefObject } from "react";
import {
  currentMonitor,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
} from "@tauri-apps/api/window";
import { desktop } from "./bridge";

export function usePanelWindow(shell: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!desktop || !shell.current) return;
    const element = shell.current;
    const wrapper = element.parentElement;
    if (!wrapper) return;
    const padding = getComputedStyle(wrapper);
    const horizontalPadding =
      parseFloat(padding.paddingLeft) + parseFloat(padding.paddingRight);
    const verticalPadding =
      parseFloat(padding.paddingTop) + parseFloat(padding.paddingBottom);
    // When exiting immersion the native window is still wide for a frame.
    // Keep the chat at its normal width so canvases never resize against
    // a transient desktop layout before switching back to the narrow one.
    const panelWidth = 720 + horizontalPadding;
    wrapper.style.maxWidth = panelWidth + "px";
    const w = getCurrentWindow();
    let disposed = false,
      running = false,
      dirty = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let desired = 0,
      applied = 0;
    let factor = 1;
    let monitorReady = false;
    let immersive = false;
    let restore:
      { x: number; y: number; width: number; height: number } | undefined;
    const heightRatio = () =>
      element.hasAttribute("data-artifacts") ? 0.92 : 0.8;
    let area = {
      position: { x: 0, y: 0 },
      size: { width: 1920, height: 1080 },
    };
    const resize = async () => {
      if (running || disposed) {
        dirty = true;
        return;
      }
      running = true;
      try {
        do {
          dirty = false;
          const target = desired;
          const size = await w.innerSize();
          const pos = await w.outerPosition();
          if (disposed) return;
          // The chat underneath keeps its own width and height. Change only
          // the native window here, using the same queue as ordinary resizes.
          if (immersive) {
            if (!restore) {
              restore = {
                x: pos.x,
                y: pos.y,
                width: size.width / factor,
                height: size.height / factor,
              };
              const width = Math.min(
                1280,
                Math.floor(area.size.width / factor - 24),
              );
              const height = Math.min(
                960,
                Math.floor(area.size.height / factor - 24),
              );
              const x = Math.round(
                area.position.x + (area.size.width - width * factor) / 2,
              );
              const y = Math.round(
                area.position.y + (area.size.height - height * factor) / 2,
              );
              await w.setPosition(new PhysicalPosition(x, y));
              if (immersive && !disposed)
                await w.setSize(new LogicalSize(width, height));
            }
            continue;
          }
          if (restore) {
            const saved = restore;
            restore = undefined;
            await w.setSize(new LogicalSize(saved.width, saved.height));
            if (!disposed)
              await w.setPosition(new PhysicalPosition(saved.x, saved.y));
            applied = saved.height;
            if (Math.abs(target - applied) >= 2) dirty = true;
            continue;
          }
          const width = Math.min(panelWidth, area.size.width / factor - 24);
          // Keep the top edge stable. Only move when the monitor boundary requires it.
          const top = Math.max(
            area.position.y + 12 * factor,
            Math.min(
              pos.y,
              area.position.y +
                area.size.height -
                target * factor -
                12 * factor,
            ),
          );
          const left = Math.max(
            area.position.x + 12 * factor,
            Math.min(
              pos.x,
              area.position.x + area.size.width - width * factor - 12 * factor,
            ),
          );
          if (top !== pos.y || left !== pos.x)
            await w.setPosition(new PhysicalPosition(left, top));
          if (disposed) return;
          if (
            Math.abs(target - size.height / factor) >= 2 ||
            Math.abs(width - size.width / factor) >= 2
          )
            await w.setSize(new LogicalSize(width, target));
          applied = target;
        } while (dirty && !disposed);
      } catch (error) {
        console.error("Panel resize failed", error);
      } finally {
        running = false;
      }
    };
    const measure = () => {
      if (disposed || !monitorReady) return;
      const active = document.documentElement.hasAttribute("data-immersive");
      if (active !== immersive) {
        immersive = active;
        clearTimeout(timer);
        void resize();
      }
      if (immersive) return;
      const maximum = Math.floor((area.size.height / factor) * heightRatio());
      document.documentElement.style.setProperty(
        "--panel-max",
        `${maximum - verticalPadding}px`,
      );
      const noticeHeight =
        element.querySelector(".notice")?.getBoundingClientRect().height || 0;
      element.style.setProperty("--notice-height", `${noticeHeight}px`);
      let height = 2;
      for (const child of element.children) {
        if (getComputedStyle(child).position !== "absolute")
          height += child.getBoundingClientRect().height;
      }
      for (const region of element.querySelectorAll<HTMLElement>(
        ".animated-region",
      ))
        height +=
          Number(region.dataset.regionHeight || 0) -
          region.getBoundingClientRect().height;
      if (element.classList.contains("has-settings"))
        height = Math.max(
          height,
          Math.min(560, (area.size.height / factor) * 0.8 - verticalPadding),
        );
      else if (element.classList.contains("has-modal"))
        height = Math.max(
          height,
          Math.min(300, (area.size.height / factor) * 0.8 - verticalPadding),
        );
      const next = Math.min(Math.ceil(height) + verticalPadding, maximum);
      if (Math.abs(next - desired) < 2) return;
      desired = next;
      clearTimeout(timer);
      // Reserve transparent space before expansion; release it after collapse finishes.
      if (!applied || next > applied) void resize();
      else timer = setTimeout(() => void resize(), 320);
    };
    const monitor = async () => {
      const [scale, screen] = await Promise.all([
        w.scaleFactor(),
        currentMonitor(),
      ]);
      if (disposed) return;
      factor = scale;
      monitorReady = true;
      area = screen?.workArea || {
        position: { x: 0, y: 0 },
        size: {
          width: window.screen.availWidth * factor,
          height: window.screen.availHeight * factor,
        },
      };
      measure();
    };
    const observer = new ResizeObserver(measure);
    const mutations = new MutationObserver(measure);
    observer.observe(element);
    mutations.observe(element, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-region-height", "data-artifacts"],
    });
    mutations.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-immersive"],
    });
    window.addEventListener("resize", monitor);
    void monitor();
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer.disconnect();
      mutations.disconnect();
      wrapper.style.removeProperty("max-width");
      window.removeEventListener("resize", monitor);
    };
  }, [shell]);
}
