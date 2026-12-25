declare module "virtual:atlas" {
 const snapshot:{texts:Record<string,string>,tree:{path:string,kind:"dir"|"file"}[],model:Pick<import("@atlas/shared").ArchModel,"nodes"|"edges">};
 export default snapshot;
}
declare const __ATLAS_SNAPSHOT__:typeof import("virtual:atlas").default;
