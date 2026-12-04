export interface PublisherBrand {
  name: string;
  accent: string;
  darkAccent: string;
}
export declare const defaultBrand: Readonly<PublisherBrand>;
export declare function validateBrand(value: unknown): PublisherBrand;
export declare function loadBrand(configPath?: string): PublisherBrand;
