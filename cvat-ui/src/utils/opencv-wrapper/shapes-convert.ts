// Copyright (C) 2022 Intel Corporation
// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import { clamp } from 'utils/math';
import { ObjectState, ShapeType, getCore } from 'cvat-core-wrapper';
import { ShapesConvertModel, ShapesConvertResult } from './opencv-interfaces';
import { MatType } from './opencv-wrapper';

const core = getCore();

export type ShapesConverter = ShapesConvertModel;

export default class ShapesConvertImplementation implements ShapesConverter {
    public name: string;
    private imageData: ImageData | null;
    private cv: any;

    constructor(cv: any) {
        this.cv = cv;
        this.imageData = null;
        this.name = 'Converter';
    }

    public async polygonToMask(points: number[]): Promise<ShapesConvertResult> {
        try {
            // Convert mask to polygons
            const polygons = await this.coreMaskToPolygon(points);
            return { updated: true, points: polygons }; // Flatten to [x1, y1, x2, y2, ...]
            // Create a new shape for each contour
            // for (const polygonPoints of polygons) {
            //     convertedShapes.push({
            //         ...shape,
            //         type: 'polygon',
            //         points: polygonPoints
            //     });
            // }
        } catch (e: any) {
            console.error('Failed to convert mask to polygon:', e);
            return { updated: false, points: [] };
        }
    }

    private checkMask(points: number[]): void {
        /** Validate RLE data sum equals mask area. */
        const [x, y, width, height] = points.slice(-4);
        const rleSum = points.slice(0, -4).reduce((sum, val) => sum + val, 0);
        const expectedSize = (width - x + 1) * (height - y + 1);
        if (rleSum !== expectedSize) {
            throw new Error(`Incorrect mask, RLE sum (${rleSum}) != mask dimension (${expectedSize})`);
        }
    }

    private coreMaskToPolygon(points: number[]): number[][] {
        /** Convert RLE mask to polygon points using OpenCVWrapper utilities. */
        // Extract bounding box
        const [x, y, width, height] = points.slice(-4);
        const w = Math.floor(width - x + 1);
        const h = Math.floor(height - y + 1);
        const rleData = points.slice(0, -4);

        // Validate mask
        this.checkMask(points);

        // Decode RLE to binary mask using cvat-core-wrapper
        const maskData = core.utils.rle2Mask(rleData, w, h);
        const mask = this.cv.mat.fromData(w, h, MatType.CV_8UC1, maskData);

        try {
            // Find contours using OpenCVWrapper
            const contours = this.cv.contours.findContours(mask, false);
            // console.log('Contours found:', contours.length);
            // console.log('Contours :', contours);

            // Process contours
            const validContours: number[][] = [];
            for (const contour of contours) {
                // Filter contours with fewer than 3 vertices (6 points)
                // if (contour.length < 6) {
                //     continue;
                // }

                // Simplify contour using approxPoly
                const approxPoints = this.cv.contours.approxPoly(contour, 1.0, true);

                // Convert to flat [x1, y1, x2, y2, ...] with offset
                const polygonPoints: number[] = [];
                for (const [px, py] of approxPoints) {
                    polygonPoints.push(px + x, py + y);
                }

                if (polygonPoints.length >= 6) {
                    validContours.push(polygonPoints);
                }
            }

            if (validContours.length === 0) {
                throw new Error('Empty contour received from state');
            }
            return validContours;
        } finally {
            mask.delete();
        }
    }

}
