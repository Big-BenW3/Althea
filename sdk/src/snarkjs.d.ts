/**
 * snarkjs ships no type declarations. Only the two functions Althea uses
 * are declared here, with the shapes its documentation specifies.
 */
declare module "snarkjs" {
  export namespace groth16 {
    function fullProve(
      input: object,
      wasmPath: string | { type: "mem"; data: Uint8Array },
      zkeyPath: string | { type: "mem"; data: Uint8Array },
      logger?: unknown,
    ): Promise<{
      proof: {
        pi_a: string[];
        pi_b: string[][];
        pi_c: string[];
        protocol: string;
        curve: string;
      };
      publicSignals: string[];
    }>;

    function verify(
      verificationKey: object,
      publicSignals: string[],
      proof: object,
      logger?: unknown,
    ): Promise<boolean>;
  }
}
