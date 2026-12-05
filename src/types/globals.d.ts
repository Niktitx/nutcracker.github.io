/// <reference types="vite/client" />
declare const AFRAME: any;
declare const THREE: any;

interface AFrameEntity extends HTMLElement {
  setAttribute(name: string, value: any): void;
  setObject3D(name: string, object: any): void;
}
interface HTMLElementTagNameMap {
  'a-entity': AFrameEntity;
}
