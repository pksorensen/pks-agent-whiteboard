export interface Geometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PostitColor = 'yellow' | 'pink' | 'blue' | 'green' | 'purple' | 'orange';

export interface ImageCard extends Geometry {
  kind: 'image';
  id: string;
  createdAt: string;
  path: string;
  caption?: string;
}

export interface PostitCard extends Geometry {
  kind: 'postit';
  id: string;
  createdAt: string;
  text: string;
  color: PostitColor;
  title?: string;
}

export interface DrawioCard extends Geometry {
  kind: 'drawio';
  id: string;
  createdAt: string;
  xml: string;
  title?: string;
}

export type Card = ImageCard | PostitCard | DrawioCard;

export const DEFAULT_SIZES: Record<Card['kind'], { w: number; h: number }> = {
  image: { w: 320, h: 240 },
  postit: { w: 220, h: 180 },
  drawio: { w: 480, h: 360 },
};
