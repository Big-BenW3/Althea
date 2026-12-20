// circomlibjs is plain JavaScript with no published types. Only the two
// builders this service uses are declared.
declare module "circomlibjs" {
  export function buildEddsa(): Promise<any>;
  export function buildPoseidon(): Promise<any>;
}
