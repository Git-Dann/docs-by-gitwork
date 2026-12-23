"use client";

/**
 * Getting a post out of Foundry (§444): copy the words, copy or download the image, and open
 * LinkedIn with the post already in the box. Foundry never posts: the person presses Post.
 */

import { useMemo } from "react";
import { useToast } from "@/components/ui/toast";
import type { SocialPostFields } from "@/types/social";
import { carouselFiles, carouselPdf, carouselZip, fileName, pngOf, saveBlob } from "./kit";

/** The images a post goes out with: every page, or only the first. */
export function pagesOf(post: Pick<SocialPostFields, "carousel" | "slides">) {
  return post.carousel ? post.slides : post.slides.slice(0, 1);
}

/** LinkedIn's own composer, with the words in it. A very long post won't fit in a link. */
export function linkedInUrl(text: string): string {
  const url = `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}`;
  return url.length <= 7000 ? url : "https://www.linkedin.com/feed/?shareActive=true";
}

export function usePostActions(owner: { id: string; name: string }) {
  const { success, error, toast } = useToast();
  return useMemo(() => {
    const failed = (e: unknown, fallback: string) => error(e instanceof Error && e.message ? e.message : fallback);

    const copyText = async (text: string, what: string) => {
      try {
        await navigator.clipboard.writeText(text);
        success(`${what} copied`);
      } catch {
        error("Your browser blocked the copy", "Select the words and copy them yourself.");
      }
    };

    /** The PNG goes in as a promise, so Safari still counts it as part of the click. */
    const putImage = (post: SocialPostFields, page: number) => {
      const pages = pagesOf(post);
      return navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(pages[page] ?? pages[0], page + 1, pages.length, owner.id) })]);
    };

    const downloadImage = async (post: SocialPostFields, page: number) => {
      const pages = pagesOf(post);
      try {
        const name = fileName(owner.name, post.slides[0], post.date);
        saveBlob(await pngOf(pages[page] ?? pages[0], page + 1, pages.length, owner.id), pages.length > 1 ? `${name}-${page + 1}.png` : `${name}.png`);
        success("Image downloaded");
      } catch (e) {
        failed(e, "The image couldn't be made.");
      }
    };

    const copyImage = async (post: SocialPostFields, page: number) => {
      try {
        await putImage(post, page);
        success("Image copied", "Paste it straight into your post.");
      } catch {
        // Firefox on some systems, and any page that lost focus: the file is the next best thing.
        await downloadImage(post, page);
      }
    };

    const savePdf = async (post: SocialPostFields) => {
      const name = fileName(owner.name, post.slides[0], post.date);
      saveBlob(await carouselPdf(pagesOf(post), name, owner.id), `${name}.pdf`);
    };

    const downloadPdf = async (post: SocialPostFields) => {
      try {
        await savePdf(post);
        success("Carousel downloaded", "In LinkedIn, add it with the document button.");
      } catch (e) {
        failed(e, "The carousel couldn't be made.");
      }
    };

    const downloadAll = async (post: SocialPostFields) => {
      try {
        const name = fileName(owner.name, post.slides[0], post.date);
        saveBlob(await carouselZip(pagesOf(post), name, owner.id), `${name}.zip`);
        success("Images downloaded");
      } catch (e) {
        failed(e, "The images couldn't be made.");
      }
    };

    /** Puts the picture where LinkedIn can take it, then opens LinkedIn with the words in the box. */
    const openLinkedIn = async (post: SocialPostFields) => {
      const url = linkedInUrl(post.text);
      const carousel = pagesOf(post).length > 1;
      let ready = "";
      try {
        if (carousel) {
          await savePdf(post);
          ready = "The carousel PDF is in your downloads. Add it with LinkedIn's document button.";
        } else {
          await putImage(post, 0);
          ready = "The image is copied. Paste it into the post.";
        }
      } catch {
        await downloadImage(post, 0);
        ready = "The image is in your downloads. Add it to the post.";
      }
      const opened = window.open(url, "_blank");
      if (opened) opened.opener = null;
      toast({
        title: opened ? "LinkedIn is open with your words in it" : "Your browser blocked the new tab",
        description: ready,
        duration: 12_000,
        ...(opened ? {} : { action: { label: "Open LinkedIn", onAction: () => void window.open(url, "_blank", "noopener") }, actionVariant: "default" as const }),
      });
    };

    /** The phone's own share sheet, with the images attached. The words are copied too: apps often drop them. */
    const share = async (post: SocialPostFields) => {
      try {
        const files = await carouselFiles(pagesOf(post), fileName(owner.name, post.slides[0], post.date), owner.id);
        await navigator.clipboard.writeText(post.text).catch(() => {});
        await navigator.share({ files, text: post.text });
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        failed(e, "Your phone couldn't share that.");
      }
    };

    return { copyText, copyImage, downloadImage, downloadPdf, downloadAll, openLinkedIn, share };
  }, [error, owner.id, owner.name, success, toast]);
}

export type PostActions = ReturnType<typeof usePostActions>;
