import { describe, expect, it } from "vitest";
import { parseStoragePublicUrl } from "@/lib/storage";

describe("borrado de objetos de Storage por URL pública (A6)", () => {
  it("extrae bucket y ruta de una URL pública del proyecto", () => {
    expect(
      parseStoragePublicUrl(
        "https://x.supabase.co/storage/v1/object/public/post-images/uid/foto-1.jpg",
      ),
    ).toEqual({ bucket: "post-images", path: "uid/foto-1.jpg" });
    expect(
      parseStoragePublicUrl(
        "https://x.supabase.co/storage/v1/object/public/reel-videos/uid/clip%20final.mp4?token=abc",
      ),
    ).toEqual({ bucket: "reel-videos", path: "uid/clip final.mp4" });
  });

  it("rechaza URLs ajenas, buckets desconocidos y rutas con ..", () => {
    expect(parseStoragePublicUrl("https://example.com/foto.jpg")).toBeNull();
    expect(
      parseStoragePublicUrl(
        "https://x.supabase.co/storage/v1/object/public/descargas/app.apk",
      ),
    ).toBeNull();
    expect(
      parseStoragePublicUrl(
        "https://x.supabase.co/storage/v1/object/public/avatars/../secreto",
      ),
    ).toBeNull();
    expect(parseStoragePublicUrl(null)).toBeNull();
    expect(parseStoragePublicUrl("")).toBeNull();
  });
});
