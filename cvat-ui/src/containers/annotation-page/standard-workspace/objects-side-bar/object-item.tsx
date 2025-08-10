// Copyright (C) 2021-2022 Intel Corporation
// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import React from 'react';
import { connect } from 'react-redux';

import {
    updateAnnotationsAsync,
    changeFrameAsync,
    changeGroupColorAsync,
    pasteShapeAsync,
    updateActiveControl as updateActiveControlAction,
    copyShape as copyShapeAction,
    activateObject as activateObjectAction,
    switchPropagateVisibility as switchPropagateVisibilityAction,
    removeObject as removeObjectAction,
    createAnnotationsAsync,
} from 'actions/annotation-actions';
import {
    ActiveControl, CombinedState, ColorBy,
    Workspace,
} from 'reducers';
import { openAnnotationsActionModal } from 'components/annotation-page/annotations-actions/annotations-actions-modal';
import ObjectStateItemComponent from 'components/annotation-page/standard-workspace/objects-side-bar/object-item';
import { getColor } from 'components/annotation-page/standard-workspace/objects-side-bar/shared';
import openCVWrapper, { MatType } from 'utils/opencv-wrapper/opencv-wrapper';
import { shift } from 'utils/math';
import {
    Label, ObjectState, Attribute, Job, ShapeType, ObjectType, Source, getCore,
} from 'cvat-core-wrapper';
import { Canvas, CanvasMode } from 'cvat-canvas-wrapper';
import { Canvas3d } from 'cvat-canvas3d-wrapper';
import { filterApplicableLabels } from 'utils/filter-applicable-labels';
import { toClipboard } from 'utils/to-clipboard';

interface OwnProps {
    readonly: boolean;
    clientID: number;
    objectStates: ObjectState[];
}

interface StateToProps {
    objectState: ObjectState;
    labels: Label[];
    attributes: Attribute[];
    jobInstance: Job;
    frameNumber: number;
    activated: boolean;
    colorBy: ColorBy;
    ready: boolean;
    activeControl: ActiveControl;
    minZLayer: number;
    maxZLayer: number;
    normalizedKeyMap: Record<string, string>;
    canvasInstance: Canvas | Canvas3d;
    workspace: Workspace;
}

interface DispatchToProps {
    changeFrame(frame: number): void;
    updateState(objectState: ObjectState): void;
    activateObject: (activatedStateID: number | null, activatedElementID: number | null) => void;
    removeObject: (objectState: ObjectState) => void;
    copyShape: (objectState: ObjectState) => void;
    switchPropagateVisibility: (visible: boolean) => void;
    changeGroupColor(group: number, color: string): void;
    updateActiveControl(activeControl: ActiveControl): void;
    createAnnotations: (objectStates: ObjectState[]) => void;
}

function mapStateToProps(state: CombinedState, own: OwnProps): StateToProps {
    const {
        annotation: {
            annotations: {
                activatedStateID,
                zLayer: { min: minZLayer, max: maxZLayer },
            },
            job: { attributes: jobAttributes, instance: jobInstance, labels },
            player: {
                frame: { number: frameNumber },
            },
            canvas: { instance: canvasInstance, ready, activeControl },
            workspace,
        },
        settings: {
            shapes: { colorBy },
        },
        shortcuts: { normalizedKeyMap },
    } = state;

    const { objectStates: states, clientID } = own;
    const stateIDs = states.map((_state: any): number => _state.clientID);
    const index = stateIDs.indexOf(clientID);

    return {
        objectState: states[index],
        attributes: jobAttributes[states[index].label.id as number],
        labels,
        ready,
        activeControl,
        colorBy,
        jobInstance: jobInstance as Job,
        frameNumber,
        activated: activatedStateID === clientID,
        minZLayer,
        maxZLayer,
        normalizedKeyMap,
        canvasInstance: canvasInstance as Canvas | Canvas3d,
        workspace,
    };
}

function mapDispatchToProps(dispatch: any): DispatchToProps {
    return {
        changeFrame(frame: number): void {
            dispatch(changeFrameAsync(frame));
        },
        updateState(state: any): void {
            dispatch(updateAnnotationsAsync([state]));
        },
        activateObject(activatedStateID: number | null): void {
            dispatch(activateObjectAction(activatedStateID, null, null));
        },
        removeObject(objectState: any): void {
            dispatch(removeObjectAction(objectState, false));
        },
        copyShape(objectState: any): void {
            dispatch(copyShapeAction(objectState));
            dispatch(pasteShapeAsync());
        },
        switchPropagateVisibility(visible: boolean): void {
            dispatch(switchPropagateVisibilityAction(visible));
        },
        changeGroupColor(group: number, color: string): void {
            dispatch(changeGroupColorAsync(group, color));
        },
        updateActiveControl(activeControl: ActiveControl): void {
            dispatch(updateActiveControlAction(activeControl));
        },
        createAnnotations(objectStates: ObjectState[]): void {
            dispatch(createAnnotationsAsync(objectStates));
        },
    };
}

type Props = StateToProps & DispatchToProps & OwnProps;
interface State {
    labels: Label[];
    elements: number[];
}

class ObjectItemContainer extends React.PureComponent<Props, State> {
    public constructor(props: Props) {
        super(props);
        this.state = {
            labels: props.labels,
            elements: props.objectState.elements.map((el: ObjectState) => el.clientID as number),
        };
    }

    public static getDerivedStateFromProps(props: Readonly<Props>, state: Readonly<State>): State | null {
        const { objectState, labels } = props;
        const applicableLabels = filterApplicableLabels(objectState, labels);
        if (state.labels.length !== applicableLabels.length ||
            state.labels.some((label, idx) => label.id !== applicableLabels[idx].id)) {
            return {
                ...state,
                labels: applicableLabels,
            };
        }

        return null;
    }

    private copy = (): void => {
        const { objectState, readonly, copyShape } = this.props;
        if (!readonly) {
            copyShape(objectState);
        }
    };

    private propagate = (): void => {
        const { switchPropagateVisibility, readonly } = this.props;
        if (!readonly) {
            switchPropagateVisibility(true);
        }
    };

    private edit = (): void => {
        const {
            objectState, readonly, canvasInstance, updateActiveControl,
        } = this.props;

        if (!readonly && canvasInstance instanceof Canvas &&
            [ShapeType.POLYGON, ShapeType.MASK].includes(objectState.shapeType)
        ) {
            if (canvasInstance.mode() !== CanvasMode.IDLE) {
                canvasInstance.cancel();
            }

            updateActiveControl(ActiveControl.EDIT);
            canvasInstance.edit({ enabled: true, state: objectState });
        }
    };

    private slice = async (): Promise<void> => {
        const {
            objectState, readonly, canvasInstance, updateActiveControl,
        } = this.props;

        if (!readonly && canvasInstance instanceof Canvas &&
            [ShapeType.POLYGON, ShapeType.MASK].includes(objectState.shapeType)
        ) {
            if (canvasInstance.mode() !== CanvasMode.IDLE) {
                canvasInstance.cancel();
            }

            updateActiveControl(ActiveControl.SLICE);
            canvasInstance.slice({
                enabled: true,
                getContour: openCVWrapper.getContourFromState,
                clientID: objectState.clientID as number,
            });
        }
    };

    private remove = (): void => {
        const {
            objectState, readonly, removeObject,
        } = this.props;

        if (!readonly) {
            removeObject(objectState);
        }
    };

    private createURL = (): void => {
        const { objectState, frameNumber } = this.props;
        const { origin, pathname } = window.location;

        const search = `frame=${frameNumber}&type=${objectState.objectType}&serverID=${objectState.serverID}`;
        const url = `${origin}${pathname}?${search}`;

        toClipboard(url);
    };

    private switchOrientation = (): void => {
        const { objectState, readonly, updateState } = this.props;
        if (readonly) {
            return;
        }

        if (objectState.shapeType === ShapeType.CUBOID) {
            this.switchCuboidOrientation();
            return;
        }

        if ([ShapeType.POLYGON, ShapeType.POLYLINE].includes(objectState.shapeType)) {
            const reducedPoints = (objectState.points as number[]).reduce(
                (acc: number[][], _: number, index: number, array: number[]): number[][] => {
                    if (index % 2) {
                        acc.push([array[index - 1], array[index]]);
                    }

                    return acc;
                },
                [],
            );

            if (objectState.shapeType === ShapeType.POLYGON) {
                objectState.points = reducedPoints.slice(0, 1).concat(reducedPoints.reverse().slice(0, -1)).flat();
                updateState(objectState);
            } else if (objectState.shapeType === ShapeType.POLYLINE) {
                objectState.points = reducedPoints.reverse().flat();
                updateState(objectState);
            }
        }
    };

    private toBackground = (): void => {
        const { objectState, readonly, minZLayer } = this.props;

        if (!readonly) {
            objectState.zOrder = minZLayer - 1;
            this.commit();
        }
    };

    private toForeground = (): void => {
        const { objectState, readonly, maxZLayer } = this.props;

        if (!readonly) {
            objectState.zOrder = maxZLayer + 1;
            this.commit();
        }
    };

    private activate = (activeElementID?: number): void => {
        const {
            objectState, ready, activeControl, activateObject,
        } = this.props;

        if (ready && activeControl === ActiveControl.CURSOR) {
            activateObject(
                objectState.clientID,
                (Number.isInteger(activeElementID) ? activeElementID : null) as number | null,
            );
        }
    };

    private changeColor = (color: string): void => {
        const { objectState, colorBy, changeGroupColor } = this.props;

        if (colorBy === ColorBy.INSTANCE) {
            objectState.color = color;
            this.commit();
        } else if (colorBy === ColorBy.GROUP && objectState.group) {
            changeGroupColor(objectState.group.id, color);
        }
    };

    private changeLabel = (label: any): void => {
        const { objectState, readonly } = this.props;
        if (!readonly) {
            objectState.label = label;
            this.commit();
        }
    };

    private switchCuboidOrientation = (): void => {
        function cuboidOrientationIsLeft(points: number[]): boolean {
            return points[12] > points[0];
        }

        const { objectState, readonly } = this.props;

        if (!readonly && objectState.shapeType === ShapeType.CUBOID) {
            const points = objectState.points as number[];
            this.resetCuboidPerspective(false);
            objectState.points = shift(points, cuboidOrientationIsLeft(points) ? 4 : -4);
            this.commit();
        }
    };

    private resetCuboidPerspective = (commit = true): void => {
        function cuboidOrientationIsLeft(points: number[]): boolean {
            return points[12] > points[0];
        }
        const { objectState, readonly } = this.props;

        if (!readonly && objectState.shapeType === ShapeType.CUBOID) {
            const points = objectState.points as number[];
            const minD = {
                x: (points[6] - points[2]) * 0.001,
                y: (points[3] - points[1]) * 0.001,
            };

            if (cuboidOrientationIsLeft(points)) {
                points[14] = points[10] + points[2] - points[6] + minD.x;
                points[15] = points[11] + points[3] - points[7];
                points[8] = points[10] + points[4] - points[6];
                points[9] = points[11] + points[5] - points[7] + minD.y;
                points[12] = points[14] + points[0] - points[2];
                points[13] = points[15] + points[1] - points[3] + minD.y;
            } else {
                points[10] = points[14] + points[6] - points[2] - minD.x;
                points[11] = points[15] + points[7] - points[3];
                points[12] = points[14] + points[0] - points[2];
                points[13] = points[15] + points[1] - points[3] + minD.y;
                points[8] = points[12] + points[4] - points[0] - minD.x;
                points[9] = points[13] + points[5] - points[1];
            }

            objectState.points = points;
            if (commit) this.commit();
        }
    };

    private runAnnotationAction = (): void => {
        const { objectState } = this.props;
        openAnnotationsActionModal({ defaultObjectState: objectState });
    };

    private convertToMask = async (): Promise<void> => {
        const { objectState, readonly, jobInstance, removeObject, createAnnotations } = this.props;

        if (readonly) {
            return;
        }
        if (objectState.shapeType !== ShapeType.POLYGON) {
            return;
        }
        if (!jobInstance) {
            return;
        }

        try {
            const cvat = getCore();

            // Get canvas dimensions from job frame data
            const frameData = await jobInstance.frames.get(objectState.frame);
            const { width, height } = frameData;

            // Convert polygon points to mask using canvas
            const points = objectState.points as number[];
                const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');

            if (!ctx) {
                return;
            }

            // Draw polygon on canvas (background white, polygon black)
            ctx.fillStyle = 'white';
            ctx.fillRect(0, 0, width, height);
            ctx.fillStyle = 'black';
            ctx.beginPath();
            ctx.moveTo(points[0], points[1]);

            for (let i = 2; i < points.length; i += 2) {
                ctx.lineTo(points[i], points[i + 1]);
            }
            ctx.closePath();
            ctx.fill();

            // Find the bounding box of the polygon and extract only that region
            let minX = width, minY = height, maxX = 0, maxY = 0;
            for (let i = 0; i < points.length; i += 2) {
                const x = points[i];
                const y = points[i + 1];
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            }

            const intMinX = Math.floor(minX);
            const intMinY = Math.floor(minY);
            const intMaxX = Math.ceil(maxX);
            const intMaxY = Math.ceil(maxY);

            const bboxWidth = intMaxX - intMinX + 1;
            const bboxHeight = intMaxY - intMinY + 1;

            const croppedImageData = ctx.getImageData(intMinX, intMinY, bboxWidth, bboxHeight);
            const croppedMask: number[] = [];

            for (let i = 0; i < croppedImageData.data.length; i += 4) {
                croppedMask.push(croppedImageData.data[i] === 0 ? 1 : 0);
            }

            const rleData = cvat.utils.mask2Rle(croppedMask);
            const maskPoints = [...rleData, intMinX, intMinY, intMaxX, intMaxY];

            // Create new ObjectState with mask type using proper CVAT pattern
            const newObjectState = new cvat.classes.ObjectState({
                frame: objectState.frame,
                objectType: ObjectType.SHAPE,
                shapeType: ShapeType.MASK,
                label: objectState.label,
                points: maskPoints,
                source: Source.MANUAL,
                occluded: objectState.occluded || false,
                zOrder: objectState.zOrder,
                attributes: { ...objectState.attributes },
            });

            removeObject(objectState);
            createAnnotations([newObjectState]);
        } catch (error) {
            // Conversion failed silently
        }
    };

    private convertToPolygon = async (): Promise<void> => {
        const { objectState, readonly, jobInstance, removeObject, createAnnotations } = this.props;

        if (readonly || objectState.shapeType !== ShapeType.MASK || !jobInstance) {
            return;
        }

        try {
            const cvat = getCore();
            const frameData = await jobInstance.frames.get(objectState.frame);
            const { width, height } = frameData;
            const allPoints = objectState.points as number[];

            const rleData = allPoints.slice(0, -4);
            const [left, top, right, bottom] = allPoints.slice(-4);
            const maskWidth = right - left + 1;
            const maskHeight = bottom - top + 1;
            const maskData = cvat.utils.rle2Mask(rleData, maskWidth, maskHeight);

            let polygonPoints: number[] = [];

            if (openCVWrapper && openCVWrapper.isInitialized) {
                try {
                    const src = openCVWrapper.mat.fromData(maskWidth, maskHeight, MatType.CV_8UC1, maskData);
                    try {
                        const contours = openCVWrapper.contours.findContours(src, false);

                        if (contours && contours.length > 0) {
                            let largestContour = contours[0];
                            let largestArea = 0;

                            for (const contour of contours) {
                                const area = this.calculatePolygonArea(contour);
                                if (area > largestArea) {
                                    largestArea = area;
                                    largestContour = contour;
                                }
                            }

                            if (largestContour.length >= 6) {
                                polygonPoints = largestContour.map((coord, idx) => {
                                    if (idx % 2 === 0) {
                                        return coord + left;
                                    } else {
                                        return coord + top;
                                    }
                                });

                                if (polygonPoints.length > 50 * 2) {
                                    const sampledPoints = this.samplePointsToTarget(polygonPoints, 50);
                                    polygonPoints = sampledPoints;
                                }
                            }
                        }
                    } finally {
                        src.delete();
                    }
                } catch (openCVError) {
                    // OpenCV failed, will use fallback
                }
            } else if (openCVWrapper && !openCVWrapper.isInitialized) {
                try {
                    await openCVWrapper.initialize(() => {});

                    const src = openCVWrapper.mat.fromData(maskWidth, maskHeight, MatType.CV_8UC1, maskData);
                    try {
                        const contours = openCVWrapper.contours.findContours(src, false);

                        if (contours && contours.length > 0) {
                            let largestContour = contours[0];
                            let largestArea = 0;

                            for (const contour of contours) {
                                const area = this.calculatePolygonArea(contour);
                                if (area > largestArea) {
                                    largestArea = area;
                                    largestContour = contour;
                                }
                            }

                            if (largestContour.length >= 6) {
                                polygonPoints = largestContour.map((coord, idx) => {
                                    if (idx % 2 === 0) {
                                        return coord + left;
                                    } else {
                                        return coord + top;
                                    }
                                });

                                if (polygonPoints.length > 50 * 2) {
                                    const sampledPoints = this.samplePointsToTarget(polygonPoints, 50);
                                    polygonPoints = sampledPoints;
                                }
                            }
                        }
                    } finally {
                        src.delete();
                    }
                } catch (initError) {
                    // OpenCV initialization failed, will use fallback
                }
            }

            if (polygonPoints.length === 0) {
                const contourPoints = this.traceContour(maskData, maskWidth, maskHeight, left, top);
                polygonPoints = this.samplePointsToTarget(contourPoints, 50);
            }

            if (polygonPoints.length >= 6) {
                const newObjectState = new cvat.classes.ObjectState({
                    frame: objectState.frame,
                    objectType: ObjectType.SHAPE,
                    shapeType: ShapeType.POLYGON,
                    label: objectState.label,
                    points: polygonPoints,
                    source: Source.MANUAL,
                    occluded: objectState.occluded || false,
                    zOrder: objectState.zOrder,
                    attributes: { ...objectState.attributes },
                });

                removeObject(objectState);
                createAnnotations([newObjectState]);
            }
        } catch (error: any) {
            // Conversion failed silently
        }
    };

    private calculatePolygonArea(points: number[]): number {
        let area = 0;
        const n = points.length / 2;

        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            area += points[i * 2] * points[j * 2 + 1];
            area -= points[j * 2] * points[i * 2 + 1];
        }

        return Math.abs(area) / 2;
    };

    private samplePointsToTarget(points: number[], targetVertices: number): number[] {
        if (points.length <= targetVertices * 2) {
            return points;
        }

        const totalVertices = points.length / 2;
        const sampledPoints: number[] = [];

        for (let i = 0; i < targetVertices; i++) {
            const index = Math.floor((i * totalVertices) / targetVertices);
            const actualIndex = Math.min(index * 2, points.length - 2);
            sampledPoints.push(points[actualIndex], points[actualIndex + 1]);
        }

        return sampledPoints;
    };

    private traceContour(
        maskData: number[],
        maskWidth: number,
        maskHeight: number,
        offsetX: number,
        offsetY: number
    ): number[] {

        // Find all boundary pixels
        const boundaryPixels: Array<{x: number, y: number}> = [];

        for (let y = 1; y < maskHeight - 1; y++) {
            for (let x = 1; x < maskWidth - 1; x++) {
                const idx = y * maskWidth + x;

                if (maskData[idx] > 0) {
                    // Check if it has at least one background neighbor
                    const neighbors = [
                        maskData[(y-1) * maskWidth + x],     // top
                        maskData[y * maskWidth + (x+1)],     // right
                        maskData[(y+1) * maskWidth + x],     // bottom
                        maskData[y * maskWidth + (x-1)]      // left
                    ];

                    if (neighbors.some(neighbor => neighbor === 0)) {
                        boundaryPixels.push({x, y});
                    }
                }
            }
        }

        if (boundaryPixels.length === 0) {
            // Fallback: rectangle
            return [offsetX, offsetY, offsetX + maskWidth, offsetY, offsetX + maskWidth, offsetY + maskHeight, offsetX, offsetY + maskHeight];
        }

        // Convert to coordinate array and apply offset
        const points: number[] = [];
        for (const pixel of boundaryPixels) {
            points.push(pixel.x + offsetX, pixel.y + offsetY);
        }

        return points;
    }


    private commit(): void {
        const { objectState, readonly, updateState } = this.props;
        if (!readonly) {
            updateState(objectState);
        }
    }

    public render(): JSX.Element {
        const { labels, elements } = this.state;
        const {
            objectState,
            attributes,
            activated,
            colorBy,
            normalizedKeyMap,
            readonly,
            jobInstance,
            workspace,
        } = this.props;

        return (
            <ObjectStateItemComponent
                jobInstance={jobInstance}
                readonly={readonly}
                activated={activated}
                objectType={objectState.objectType}
                shapeType={objectState.shapeType}
                clientID={objectState.clientID as number}
                serverID={objectState.serverID}
                locked={objectState.lock}
                labelID={objectState.label.id as number}
                isGroundTruth={objectState.isGroundTruth}
                color={getColor(objectState, colorBy)}
                attributes={attributes}
                elements={elements}
                normalizedKeyMap={normalizedKeyMap}
                labels={labels}
                colorBy={colorBy}
                workspace={workspace}
                activate={this.activate}
                remove={this.remove}
                copy={this.copy}
                createURL={this.createURL}
                propagate={this.propagate}
                switchOrientation={this.switchOrientation}
                toBackground={this.toBackground}
                toForeground={this.toForeground}
                changeColor={this.changeColor}
                changeLabel={this.changeLabel}
                edit={this.edit}
                slice={this.slice}
                resetCuboidPerspective={this.resetCuboidPerspective}
                runAnnotationAction={this.runAnnotationAction}
                convertToMask={this.convertToMask}
                convertToPolygon={this.convertToPolygon}
            />
        );
    }
}

export default connect<StateToProps, DispatchToProps, OwnProps, CombinedState>(
    mapStateToProps,
    mapDispatchToProps,
)(ObjectItemContainer);
