/**
 * ImageTransform.ts
 *
 * Applies pan/zoom/rotate/flip transforms to standalone ImageTool elements and
 * Album grid slots, delegating all interactive shortcuts (double-click, wheel,
 * Ctrl+wheel, drag, arrows, +/-, [/], 0, Esc) to the shared
 * PhotoPanZoomController.
 */

import { PhotoPanZoomController } from '../../utils/PhotoPanZoomController.js';

export interface CraftoolsTransformEl extends HTMLElement {
  _craftoolsMeta?:   Record<string, any>;
  contentArea?:      HTMLElement;
  _isImageActive?:   boolean;
  _syncSidebar?:     () => void;
}

export class ImageTransform {
  static applyTransform(element: CraftoolsTransformEl): void {
      const meta = element._craftoolsMeta;
      if (!meta) return;

      const content = element.contentArea || element;
      const img = content.querySelector('img');
      if (!img) return;

      // Internal transform: Positioning (translate), Zoom + flip (scale),
      // and Internal Rotation. Flip is folded into the zoom's own scale()
      // term (a single non-uniform scale(sx, sy)) rather than appended as
      // a separate scaleX(-1)/scaleY(-1) -- this whole style.transform is
      // always rebuilt wholesale here (never merged with a previous
      // value), so flip has to be composed into this same string, not set
      // independently elsewhere, or it would get clobbered the next time
      // zoom/position/rotation changes re-run this function.
      const zoom = meta.zoom || 1;
      const sx = zoom * (meta.flipH ? -1 : 1);
      const sy = zoom * (meta.flipV ? -1 : 1);
      img.style.transform = `translate(${meta.posX || 0}px, ${meta.posY || 0}px) scale(${sx}, ${sy}) rotate(${meta.rotation || 0}deg)`;
      img.style.transformOrigin = 'center center';
  }

  /**
   * Returns sibling image elements linked to this one (Album "cartão de
   * visita"/Business Card mode) -- via the shared `_linkedElements` array
   * (Album wizard multi-upload) or the `data-linked-id` attribute
   * (PageTool.ts's card-cloning logic). Deliberately duplicated from
   * ImageTool.ts's own private `_getLinkedSiblings()` instead of imported:
   * ImageTool.ts already imports this module (to call applyTransform()/
   * setupInteractions()), so importing back would be a circular dependency.
   * Keep both in sync if the linking mechanism ever changes.
   */
  private static _getLinkedSiblings(element: CraftoolsTransformEl & { _linkedElements?: HTMLElement[] }): HTMLElement[] {
      if (Array.isArray(element._linkedElements)) {
          return element._linkedElements.filter(el => el !== element);
      }
      const lid = element.getAttribute('data-linked-id');
      if (!lid) return [];
      return [...document.querySelectorAll<HTMLElement>(`craftools-element[data-linked-id="${lid}"]`)]
          .filter(el => el !== element);
  }

  /**
   * Propagates posX/posY/zoom/rotation to every linked sibling in real
   * time, live during the wheel/drag interaction itself -- previously only
   * panel-driven photo *swaps* (ImageTool.ts's `src` change) synced across
   * a linked Business Card set; adjusting the pan/zoom/rotation directly on
   * the canvas (this module's whole job) never touched siblings at all, so
   * e.g. a business card's front and back photo cells drifted out of sync
   * the moment you dragged/scrolled one of them.
   */
  private static _propagateToSiblings(element: CraftoolsTransformEl): void {
      const meta = element._craftoolsMeta;
      if (!meta) return;
      const srcBaseRot  = parseFloat(element.dataset['slotBaseRot']  || '0') || 0;
      const srcBaseZoom = parseFloat(element.dataset['slotBaseZoom'] || '1') || 1;
      this._getLinkedSiblings(element).forEach(sibling => {
          const s = sibling as CraftoolsTransformEl;
          if (!s._craftoolsMeta) s._craftoolsMeta = {};
          const dstBaseRot  = parseFloat(s.dataset['slotBaseRot']  || '0') || 0;
          const dstBaseZoom = parseFloat(s.dataset['slotBaseZoom'] || '1') || 1;
          const deltaRot    = dstBaseRot - srcBaseRot;

          const px0 = meta.posX || 0;
          const py0 = meta.posY || 0;
          const normRot = ((Math.round(deltaRot / 90) % 4) + 4) % 4;
          if (normRot === 1)      { s._craftoolsMeta.posX = -py0; s._craftoolsMeta.posY =  px0; }
          else if (normRot === 2) { s._craftoolsMeta.posX = -px0; s._craftoolsMeta.posY = -py0; }
          else if (normRot === 3) { s._craftoolsMeta.posX =  py0; s._craftoolsMeta.posY = -px0; }
          else                    { s._craftoolsMeta.posX =  px0; s._craftoolsMeta.posY =  py0; }

          s._craftoolsMeta.zoom = (deltaRot !== 0 && srcBaseZoom > 0 && dstBaseZoom > 0)
            ? parseFloat((((meta.zoom || 1) * dstBaseZoom) / srcBaseZoom).toFixed(2))
            : meta.zoom;
          s._craftoolsMeta.rotation = (meta.rotation || 0) + deltaRot;
          this.applyTransform(s);
      });
  }

  static setupInteractions(element: CraftoolsTransformEl): void {
      if (!element.contentArea) return;

      let initPosX = 0;
      let initPosY = 0;

      const commit = (): void => {
          this.applyTransform(element);
          this._propagateToSiblings(element);
          if (element._syncSidebar) element._syncSidebar();
      };

      PhotoPanZoomController.attach(element, {
          canInteract: () => !!element._craftoolsMeta,
          onPanStart: () => {
              initPosX = element._craftoolsMeta?.posX || 0;
              initPosY = element._craftoolsMeta?.posY || 0;
          },
          onPanMove: (dx, dy) => {
              const meta = element._craftoolsMeta;
              if (!meta) return;
              meta.posX = initPosX + dx;
              meta.posY = initPosY + dy;
              commit();
          },
          onNudge: (dx, dy) => {
              const meta = element._craftoolsMeta;
              if (!meta) return;
              meta.posX = (meta.posX || 0) + dx;
              meta.posY = (meta.posY || 0) + dy;
              commit();
          },
          onZoom: (delta) => {
              const meta = element._craftoolsMeta;
              if (!meta) return;
              meta.zoom = parseFloat(Math.max(0.1, Math.min(10, (meta.zoom || 1) + delta)).toFixed(2));
              commit();
          },
          onRotate: (deltaDeg) => {
              const meta = element._craftoolsMeta;
              if (!meta) return;
              meta.rotation = (meta.rotation || 0) + deltaDeg;
              commit();
          },
          onReset: () => {
              const meta = element._craftoolsMeta;
              if (!meta) return;
              meta.posX = 0;
              meta.posY = 0;
              meta.zoom = 1;
              meta.rotation = 0;
              commit();
          },
          hintText: 'Scroll: zoom · Ctrl+Scroll: girar · Setas: mover · 0: reset · Esc: sair',
      });
  }
}
