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

/** What is ready for the person after pressing Open in LinkedIn or Share, for the guide to say. */
export interface Sent {
  /** On the clipboard, a PDF in their downloads, an image file in their downloads, or not made. */
  image: "copied" | "pdf" | "file" | "none";
  /** False when the browser stopped the new tab. */
  opened: boolean;
  /** For the phone's share sheet: whether anything was picked in it. */
  shared?: boolean;
}

export function usePostActions(owner: { id: string; name: string }) {
  const { success, error } = useToast();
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

    const downloadImage = async (post: SocialPostFields, page: number): Promise<boolean> => {
      const pages = pagesOf(post);
      try {
        const name = fileName(owner.name, post.slides[0], post.date);
        saveBlob(await pngOf(pages[page] ?? pages[0], page + 1, pages.length, owner.id), pages.length > 1 ? `${name}-${page + 1}.png` : `${name}.png`);
        success("Image downloaded");
        return true;
      } catch (e) {
        failed(e, "The image couldn't be made.");
        return false;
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
    const openLinkedIn = async (post: SocialPostFields): Promise<Sent> => {
      const carousel = pagesOf(post).length > 1;
      let image: Sent["image"] = carousel ? "pdf" : "copied";
      try {
        await (carousel ? savePdf(post) : putImage(post, 0));
      } catch {
        // One page of a carousel isn't the carousel, so the guide offers the PDF again instead.
        image = !carousel && (await downloadImage(post, 0)) ? "file" : "none";
      }
      const opened = window.open(linkedInUrl(post.text), "_blank");
      if (opened) opened.opener = null;
      return { image, opened: !!opened };
    };

    /** The phone's own share sheet, with the images attached. The words are copied too: apps often drop them. */
    const share = async (post: SocialPostFields): Promise<Sent> => {
      try {
        const files = await carouselFiles(pagesOf(post), fileName(owner.name, post.slides[0], post.date), owner.id);
        await navigator.clipboard.writeText(post.text).catch(() => {});
        await navigator.share({ files, text: post.text });
        return { image: "copied", opened: true, shared: true };
      } catch (e) {
        // Closed without picking anything, or the images took so long to draw that the phone no
        // longer counts the tap. They're drawn now, so the guide's Share button works at once.
        if (!(e instanceof DOMException && (e.name === "AbortError" || e.name === "NotAllowedError"))) failed(e, "Your phone couldn't share that.");
        return { image: "copied", opened: false, shared: false };
      }
    };

    return { copyText, copyImage, downloadImage, downloadPdf, downloadAll, openLinkedIn, share };
  }, [error, owner.id, owner.name, success]);
}

export type PostActions = ReturnType<typeof usePostActions>;
