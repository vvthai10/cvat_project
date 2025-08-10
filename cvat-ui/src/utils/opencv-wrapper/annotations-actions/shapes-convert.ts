// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import { range, cloneDeep } from 'lodash';

import {
    Job, Task, ActionParameterType, BaseShapesAction,
    ObjectType, ObjectState, Source, ShapeType,
} from 'cvat-core-wrapper';

type Collection = Parameters<BaseShapesAction['run']>[0]['collection'];
type Shape = Collection['shapes'][0];

function imageBitmapToImageData(imageBitmap: ImageBitmap): ImageData {
    const canvas = new OffscreenCanvas(imageBitmap.width, imageBitmap.height);
    const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    ctx.drawImage(imageBitmap, 0, 0);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export default class ShapesConvertAction extends BaseShapesAction {
    public get parameters(): BaseShapesAction['parameters'] {
        return null;
    }
    #instance: Job | Task | null;
    readonly #openCVWrapper: any;
    readonly #name: string;

    public constructor(openCVWrapper: any) {
        super();
        this.#instance = null;
        this.#name = openCVWrapper.converting.shapesConvert.name;
        this.#openCVWrapper = openCVWrapper;
    }

    public async init(instance: Job | Task): Promise<void> {
        this.#instance = instance;
    }

    public async destroy(): Promise<void> {
        // nothing to destroy
    }

    public async run(
        {
            collection,
            frameData: { number },
            onProgress,
            cancelled,
        }: Parameters<BaseShapesAction['run']>[0],
    ): ReturnType<BaseShapesAction['run']> {
        console.log('MaskToPolygonAction run', collection, number);
        const noChanges = {
            created: { shapes: [] },
            deleted: collection,
        };

        if (this.#instance === null) {
            return noChanges;
        }

        if (!this.#openCVWrapper.isInitialized) {
            onProgress('ConvertWrapper library initialization', 0);
            await this.#openCVWrapper.initialize(() => {});
            if (cancelled()) {
                return noChanges;
            }
        }

        onProgress('Action is running', 0);
        if (cancelled()) {
            return noChanges;
        }

        const convert = this.#openCVWrapper.converting.shapesConvert.model();

        const frameData = await this.#instance.frames.get(number);
        const image = await frameData.data();
        const img_width = image.renderWidth;
        const img_height = image.renderHeight;
        console.log('Image data:', img_width, img_height);
        const { shapes } = collection;
        const convertedShapes = await Promise.all(
            shapes.map(async (shape) => {
                if (shape.type !== 'mask') {
                    return shape;
                }

                if (!shape.points) {
                    return shape;
                }

                // Extract bounding box from the last 4 points
                const [x, y, width, height] = shape.points.slice(-4);
                const rleSum = shape.points.slice(0, -4).reduce((sum, val) => sum + val, 0);
                const expectedSize = (width - x + 1) * (height - y + 1);
                if (rleSum !== expectedSize) {
                    return shape; // Invalid RLE data, skip conversion
                }

                const result = await convert.polygonToMask(shape.points);
                if (!result.updated || result.points.length === 0) {
                    console.warn('Failed to convert mask to polygon:', shape);
                    return shape; // Skip conversion if it fails
                }

                // if (result.points.flat().length < 6) {
                //     console.warn('Converted polygon has fewer than 3 vertices:', shape);
                //     return shape; // Skip conversion if polygon is too small
                // }

                // Create a new shape object with polygon type
                // return {
                //     ...shape,
                //     type: 'polygon',
                //     points: result.points.flat(), // Flatten to [x1, y1, x2, y2, ...]
                // // };
                // return result.points.map((contour) => ({
                //     ...shape,
                //     type: 'polygon',
                //     points: contour,
                // }));
                return [result.points.reduce((maxContour, contour) => contour.length > maxContour.length ? contour : maxContour, [])].map((contour) => ({
                    ...shape,
                    type: 'polygon',
                    points: contour,
                }));
            }),
        );

        console.log('Converted shapes:', convertedShapes);

        return {
            created: { shapes: convertedShapes.flat() },
            deleted: collection,
        };
    }

    public applyFilter(
        input: Parameters<BaseShapesAction['applyFilter']>[0],
    ): ReturnType<BaseShapesAction['applyFilter']> {
        const { collection, frameData } = input;

        return {
            shapes: collection.shapes
                .filter((shape) => shape.frame === frameData.number && ShapeType.MASK === shape.type),
        };
    }

    public isApplicableForObject(objectState: ObjectState): boolean {
        return objectState.shapeType === ShapeType.POLYGON;
    }

    public get name(): BaseShapesAction['name'] {
        return this.#name;
    }

    // private rleToMask(rleData: number[], width: number, height: number): number[][] {
    //     const mask: number[][] = Array(height)
    //         .fill(0)
    //         .map(() => Array(width).fill(0));

    //     let currentPos = 0;
    //     let value = 0; // Start with background (0)

    //     for (const count of rleData) {
    //         for (let i = 0; i < count; i++) {
    //             const row = Math.floor(currentPos / width);
    //             const col = currentPos % width;

    //             if (row < height && col < width) {
    //                 mask[row][col] = value;
    //             }
    //             currentPos++;
    //         }
    //         value = 1 - value; // Toggle between 0 and 1
    //     }

    //     return mask;
    // }
    // private async getContoursFromMask(
    //     mask: number[][],
    //     width: number,
    //     height: number,
    //     xOffset: number,
    //     yOffset: number,
    // ): Promise<number[][][]> {
    //     // Create an OpenCV Mat from the mask
    //     const mat = new (self as any).cv.Mat(height, width, (self as any).cv.CV_8UC1);
    //     for (let i = 0; i < height; i++) {
    //         for (let j = 0; j < width; j++) {
    //             mat.data[i * width + j] = mask[i][j] * 255; // Convert to 0 or 255 for OpenCV
    //         }
    //     }

    //     // Find contours
    //     const contours = new (self as any).cv.MatVector();
    //     const hierarchy = new (self as any).cv.Mat();
    //     (self as any).cv.findContours(
    //         mat,
    //         contours,
    //         hierarchy,
    //         (self as any).cv.RETR_EXTERNAL,
    //         (self as any).cv.CHAIN_APPROX_SIMPLE
    //     );

    //     // Convert contours to points and apply offset
    //     const contourPoints: number[][][] = [];
    //     for (let i = 0; i < contours.size(); i++) {
    //         const contour = contours.get(i);
    //         const points: number[][] = [];
    //         for (let j = 0; j < contour.data32S.length; j += 2) {
    //             const x = contour.data32S[j] + xOffset;
    //             const y = contour.data32S[j + 1] + yOffset;
    //             points.push([x, y]);
    //         }
    //         contourPoints.push(points);
    //     }

    //     // Clean up
    //     mat.delete();
    //     contours.delete();
    //     hierarchy.delete();

    //     return contourPoints;
    // }

    // private contoursToPolygonPoints(contours: number[][][]): number[][] {
    //     // For simplicity, take the first contour (or merge multiple if needed)
    //     if (contours.length === 0) {
    //         return [];
    //     }

    //     const contour = contours[0]; // Use the first contour
    //     const points = new (self as any).cv.Mat();
    //     points.data32S = new Int32Array(contour.flat());

    //     // Simplify the contour using Douglas-Peucker
    //     const approx = new (self as any).cv.Mat();
    //     (self as any).cv.approxPolyDP(points, approx, 1.0, true);

    //     // Convert to array of [x, y] points
    //     const polygonPoints: number[][] = [];
    //     for (let i = 0; i < approx.data32S.length; i += 2) {
    //         polygonPoints.push([approx.data32S[i], approx.data32S[i + 1]]);
    //     }

    //     // Clean up
    //     points.delete();
    //     approx.delete();

    //     return polygonPoints;
    // }
}
