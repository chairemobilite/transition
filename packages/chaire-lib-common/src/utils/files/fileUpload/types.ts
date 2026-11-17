/*
 * Copyright 2025, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */

/**
 * Information sent with each chunk of an uploaded file: the position of the
 * chunk in the file
 */
export type UploadChunkInfo = {
    chunkIndex: number;
    totalChunks: number;
};

export type FileUploadStatus =
    | {
          status: 'notUploaded';
      }
    | {
          status: 'uploading';
          progress: number;
      }
    | {
          status: 'error';
          error: string | Error;
      }
    | {
          status: 'completed';
      }
    | {
          status: 'aborted';
      };
