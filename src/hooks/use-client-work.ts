"use client";

import { useQuery } from "@tanstack/react-query";
import { getClientWork } from "@/lib/api";

/** Every client's late, stuck and waiting work (§482). */
export function useClientWork() {
  return useQuery({ queryKey: ["tasks", "client-work"], queryFn: getClientWork, staleTime: 30_000, refetchInterval: 120_000 });
}
