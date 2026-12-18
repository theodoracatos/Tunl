#!/bin/sh
# assemble.sh <dir> : frames/f%04d.png (N+30 frames) -> seamless loop mp4 + sheet
D=$1; N=$(($(ls $D/frames | wc -l) - 30))
ffmpeg -loglevel error -y -framerate 30 -i $D/frames/f%04d.png -filter_complex "[0]split=3[a][b][c];[a]trim=start_frame=$N:end_frame=$((N+30)),setpts=PTS-STARTPTS[tail];[b]trim=end_frame=30,setpts=PTS-STARTPTS[head];[c]trim=start_frame=30:end_frame=$N,setpts=PTS-STARTPTS[mid];[tail][head]xfade=transition=fade:duration=${XF:-1}:offset=0[x];[x][mid]concat=n=2:v=1,format=yuv420p[v]" -map "[v]" -r 30 -c:v libx264 -preset slow -crf ${CRF:-18} -profile:v high -level 5.1 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart -an $D/out.mp4
ffprobe -v error -show_entries format=duration,size -of compact $D/out.mp4
ffmpeg -loglevel error -y -i $D/out.mp4 -vf "select='not(mod(n\,30))',scale=640:-1,tile=2x5" -frames:v 1 $D/sheet.jpg
