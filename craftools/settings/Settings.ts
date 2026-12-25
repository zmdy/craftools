export interface MediaTypeSize {
  key:         string;
  name:        string;
  icon:        string;
  description: string;
  size:        string;
  sizeUnit:    string;
  /** Optional launch action handled by Setup/craftools on selection. */
  action?:     'openPhoto' | 'startPhotoMask' | 'customSize';
}

export interface MediaType {
  name:        string;
  description: string;
  icon:        string;
  sizes:       MediaTypeSize[];
}

export interface CraftoolsSettingsShape {
  mediaTypes: Record<string, MediaType>;
}

export const Craftools_Settings: CraftoolsSettingsShape = {
    mediaTypes: {
        paper: {
            name: "Artes impressas",
            description: "Papelaria, agendas, cartões e impressão",
            icon: "menu_book",
            sizes: [
                { key: "a4",           name: "A4",            icon: "description",  description: "Papel timbrado, agendas, certificados", size: "210,297", sizeUnit: "mm" },
                { key: "a4Landscape",  name: "A4 Horizontal", icon: "crop_landscape", description: "Planners de mesa, certificados horizontais", size: "297,210", sizeUnit: "mm" },
                { key: "a5",           name: "A5",            icon: "menu_book",    description: "Blocos, cadernos e convites", size: "148,210", sizeUnit: "mm" },
                { key: "a6",           name: "A6",            icon: "photo",        description: "Postais, flyers e fotos", size: "105,148", sizeUnit: "mm" },
                { key: "a3",           name: "A3",            icon: "map",          description: "Cartazes e calendários grandes", size: "297,420", sizeUnit: "mm" },
                { key: "photo10x15",   name: "Foto 10×15",    icon: "image",        description: "Revelação padrão de fotos", size: "100,150", sizeUnit: "mm" },
                { key: "businessCard", name: "Cartão de Visita", icon: "badge",     description: "Cartão comercial padrão", size: "90,50", sizeUnit: "mm" },
            ],
        },
        screen: {
            name: "Editor de Fotos",
            description: "Importe, recorte, ajuste cores e aplique filtros",
            icon: "photo_camera_back",
            sizes: [
                { key: "openPhoto",      name: "Abrir foto",     icon: "upload",       description: "Importe uma foto do computador no tamanho real", size: "*",         sizeUnit: "px", action: "openPhoto" },
                { key: "photoMask",      name: "Foto em Forma",  icon: "interests",    description: "Recorte em coração, estrela, selo ou quebra-cabeça", size: "1080,1080", sizeUnit: "px", action: "startPhotoMask" },
                { key: "photoSquare",    name: "Quadrado 1:1",   icon: "crop_square",  description: "Tela quadrada para edição e colagens", size: "1080,1080", sizeUnit: "px" },
                { key: "photoPortrait",  name: "Retrato 4:5",    icon: "crop_portrait", description: "Proporção vertical para retratos", size: "1080,1350", sizeUnit: "px" },
                { key: "photoLandscape", name: "Paisagem 16:9",  icon: "crop_16_9",    description: "Tela widescreen para fundos e capas", size: "1920,1080", sizeUnit: "px" },
            ],
        },
        socialMedia: {
            name: "Redes Sociais",
            description: "Posts, stories, thumbnails e capas em pixels",
            icon: "dataset_linked",
            sizes: [
                { key: "instagramSquare",   name: "Instagram Quadrado", icon: "crop_square",   description: "Feed clássico 1:1", size: "1080,1080", sizeUnit: "px" },
                { key: "instagramPortrait", name: "Instagram Retrato",  icon: "crop_portrait", description: "Feed vertical 4:5", size: "1080,1350", sizeUnit: "px" },
                { key: "storyReels",        name: "Story / Reels",      icon: "smartphone",    description: "Instagram, TikTok e Status (9:16)", size: "1080,1920", sizeUnit: "px" },
                { key: "youtubeThumb",      name: "YouTube Thumbnail",  icon: "smart_display", description: "Capa de vídeo 16:9", size: "1280,720",  sizeUnit: "px" },
                { key: "facebookPost",      name: "Facebook / LinkedIn", icon: "share",        description: "Post e link compartilhado", size: "1200,630",  sizeUnit: "px" },
                { key: "socialBanner",      name: "Banner / Capa",      icon: "panorama",      description: "Cabeçalho horizontal 3:1", size: "1500,500",  sizeUnit: "px" },
            ],
        },
        stickers: {
            name: "Adesivos & Corte",
            description: "Cartelas, rótulos e molduras com SVG de corte",
            icon: "content_cut",
            sizes: [
                { key: "sheetA4",     name: "Cartela A4",         icon: "grid_view",  description: "Folha inteira para plotter de corte", size: "210,297", sizeUnit: "mm" },
                { key: "sheetA5",     name: "Cartela A5",         icon: "view_comfy", description: "Meia folha compacta para adesivos", size: "148,210", sizeUnit: "mm" },
                { key: "stickerSq",   name: "Adesivo 8×8 cm",     icon: "sell",       description: "Unidade individual ou tag", size: "80,80",   sizeUnit: "mm" },
                { key: "stickerMask", name: "Foto em Forma",      icon: "interests",  description: "Imã ou recorte personalizado em mm", size: "100,100", sizeUnit: "mm", action: "startPhotoMask" },
            ],
        },
        custom: {
            name: "Personalizado",
            description: "Defina largura, altura e unidade (mm, px ou cm)",
            icon: "straighten",
            sizes: [
                { key: "customSize", name: "Tamanho personalizado", icon: "aspect_ratio", description: "Escolha exatamente as dimensões da página", size: "*", sizeUnit: "mm", action: "customSize" },
            ],
        },
    },
};
