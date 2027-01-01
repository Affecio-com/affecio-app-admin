declare module "multer" {
  import { RequestHandler } from "express";

  interface Options {
    storage?: unknown;
    limits?: {
      fieldNameSize?: number;
      fieldSize?: number;
      fields?: number;
      fileSize?: number;
      files?: number;
      parts?: number;
      headerPairs?: number;
    };
  }

  interface Multer {
    single(fieldName: string): RequestHandler;
  }

  interface MulterFactory {
    (options?: Options): Multer;
    memoryStorage(): unknown;
  }

  const multer: MulterFactory;
  export = multer;
}
