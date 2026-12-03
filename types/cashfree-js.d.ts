declare module "@cashfreepayments/cashfree-js" {
  export interface CashfreeCheckoutOptions {
    paymentSessionId: string;
    redirectTarget?: "_modal" | "_self" | "_top" | "_blank";
  }

  export interface CashfreeCheckoutResult {
    error?: {
      code?: string;
      message?: string;
    };
    redirect?: boolean;
    paymentDetails?: {
      paymentMessage?: string;
      [key: string]: unknown;
    };
  }

  export interface CashfreeInstance {
    checkout(
      options: CashfreeCheckoutOptions
    ): Promise<CashfreeCheckoutResult>;
  }

  export function load(options: {
    mode: "sandbox" | "production";
  }): Promise<CashfreeInstance | null>;
}
